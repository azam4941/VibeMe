import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import axios from 'axios';
import * as crypto from 'crypto';
import { Payment } from './payment.model';
import { User } from '../users/user.model';
import { UsersService } from '../users/users.service';
import {
  COLLECTIONS,
  Doc,
  FirestoreService,
  FsAlreadyExistsError,
  FsCollection,
  hydrate,
} from '../firestore/firestore.service';
import {
  SUBSCRIPTION_CURRENCY,
  SUBSCRIPTION_PLANS,
  daysLeft,
  extendExpiry,
  getPlan,
  hasActiveSubscription,
  requiresSubscription,
} from '../common/subscription.constants';

const RAZORPAY_ORDERS_URL = 'https://api.razorpay.com/v1/orders';

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  private payments: FsCollection<Payment>;

  constructor(
    private fs: FirestoreService,
    private usersService: UsersService,
  ) {
    this.payments = fs.collection<Payment>(COLLECTIONS.payments);
  }

  /**
   * Razorpay credentials come from the environment only. They are read lazily so the API still boots
   * (and women can still use the app) when payments have not been configured yet.
   */
  private getRazorpayKeys(): { keyId: string; keySecret: string } {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      this.logger.error('RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set; cannot take payments');
      throw new ServiceUnavailableException('Payments are not available right now. Please try again later.');
    }
    return { keyId, keySecret };
  }

  // ───── Status ─────

  /** What the paywall and the profile screen need: do I need to pay, until when, and the plan list. */
  async getStatus(userId: string) {
    const user = await this.usersService.findById(userId);
    const required = requiresSubscription(user);
    const active = hasActiveSubscription(user);
    return {
      required,
      hasAccess: !required || active,
      active,
      plan: active ? user.subscriptionPlan : '',
      expiresAt: active ? user.subscriptionExpiresAt : null,
      daysLeft: active ? daysLeft(user.subscriptionExpiresAt) : 0,
      currency: SUBSCRIPTION_CURRENCY,
      plans: SUBSCRIPTION_PLANS,
    };
  }

  // ───── Checkout ─────

  /** Open a Razorpay order for one plan. The amount comes from the server-side plan, never the client. */
  async createOrder(userId: string, planId: string) {
    const plan = getPlan(planId);
    if (!plan) throw new BadRequestException('Unknown subscription plan');

    const user = await this.usersService.findById(userId);
    if (!requiresSubscription(user)) {
      throw new BadRequestException('Your account does not need a subscription');
    }

    const { keyId, keySecret } = this.getRazorpayKeys();

    let orderId: string;
    try {
      const res = await axios.post(
        RAZORPAY_ORDERS_URL,
        {
          amount: plan.price * 100, // paise
          currency: SUBSCRIPTION_CURRENCY,
          receipt: `sub_${userId.slice(-8)}_${Date.now().toString(36)}`, // Razorpay caps receipts at 40 chars
          notes: { userId, planId: plan.id },
        },
        { auth: { username: keyId, password: keySecret }, timeout: 15000 },
      );
      orderId = res.data?.id;
      if (!orderId) throw new Error('Razorpay returned no order id');
    } catch (err: any) {
      this.logger.error(`Razorpay order creation failed: ${JSON.stringify(err?.response?.data) || err.message}`);
      throw new BadGatewayException('Could not start the payment. Please try again.');
    }

    // Stored under the Razorpay order id: one record per order, and that is also how it is looked up later.
    try {
      await this.payments.create(
        {
          userId,
          planId: plan.id,
          amount: plan.price,
          currency: SUBSCRIPTION_CURRENCY,
          razorpayOrderId: orderId,
          status: 'created',
        },
        orderId,
      );
    } catch (err) {
      if (err instanceof FsAlreadyExistsError) throw new BadGatewayException('Could not start the payment. Please try again.');
      throw err;
    }

    return {
      orderId,
      keyId,
      amount: plan.price * 100,
      currency: SUBSCRIPTION_CURRENCY,
      plan,
    };
  }

  /**
   * Called by the app after Razorpay checkout succeeds. Checks the signature, then adds the plan's
   * days to the user's subscription. Safe to call repeatedly: a payment is only ever applied once.
   */
  async verifyPayment(userId: string, orderId: string, paymentId: string, signature: string) {
    const { keySecret } = this.getRazorpayKeys();

    const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
    if (!this.safeEqual(expected, signature)) {
      throw new BadRequestException('Payment verification failed');
    }

    // Only the user the order was opened for can redeem it.
    const payment = await this.payments.get(orderId);
    if (!payment || payment.userId !== userId) throw new NotFoundException('Payment order not found');

    await this.settlePayment(payment, paymentId);

    const user = await this.usersService.withPhotos(await this.usersService.findById(userId));
    return { success: true, user, subscription: await this.getStatus(userId) };
  }

  /**
   * Razorpay calls this (server to server) when a payment succeeds, so a user who paid but closed the app
   * before /subscriptions/verify still gets their plan. The signature is an HMAC of the RAW request body
   * using the webhook secret (a different secret from the API key secret).
   *
   * Always safe to receive twice, or after /verify has already run: a payment is only applied once.
   * Returns 2xx for events we ignore so Razorpay does not keep retrying them.
   */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      this.logger.error('RAZORPAY_WEBHOOK_SECRET is not set; rejecting webhook');
      throw new ServiceUnavailableException('Webhook is not configured');
    }
    if (!rawBody || !signature) throw new BadRequestException('Invalid webhook request');

    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    if (!this.safeEqual(expected, signature)) {
      this.logger.warn('Razorpay webhook rejected: bad signature');
      throw new BadRequestException('Invalid webhook signature');
    }

    let event: any;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid webhook payload');
    }

    if (event?.event !== 'order.paid' && event?.event !== 'payment.captured') {
      return { received: true, handled: false };
    }

    const razorpayPayment = event.payload?.payment?.entity;
    const orderId: string | undefined = razorpayPayment?.order_id || event.payload?.order?.entity?.id;
    const paymentId: string | undefined = razorpayPayment?.id;
    if (!orderId || !paymentId) {
      this.logger.warn(`Razorpay webhook ${event.event} had no order/payment id; ignoring`);
      return { received: true, handled: false };
    }

    const payment = await this.payments.get(orderId);
    if (!payment) {
      // Not one of our orders (the same Razorpay account may serve other products).
      return { received: true, handled: false };
    }

    // The amount actually paid must match the server-side price of the plan that was ordered.
    if (typeof razorpayPayment?.amount === 'number' && razorpayPayment.amount !== payment.amount * 100) {
      this.logger.error(
        `Webhook amount mismatch for order ${orderId}: paid ${razorpayPayment.amount} paise, expected ${payment.amount * 100}`,
      );
      return { received: true, handled: false };
    }

    const applied = await this.settlePayment(payment, paymentId);
    return { received: true, handled: true, applied };
  }

  /**
   * Mark a payment paid and grant the plan, exactly once. Shared by /verify and the webhook, which can
   * race each other. Both writes (the payment becoming 'paid' and the user's new expiry) happen in ONE
   * Firestore transaction: whichever caller commits first wins, the other re-reads, sees 'paid' and does
   * nothing, and a crash can never leave a paid order without access (or access without a paid order).
   * Returns true when this call granted access.
   */
  private async settlePayment(payment: Doc<Payment>, paymentId: string): Promise<boolean> {
    if (payment.status !== 'created') return false;

    const plan = getPlan(payment.planId);
    if (!plan) {
      this.logger.error(`Paid order ${payment.razorpayOrderId} references unknown plan "${payment.planId}"`);
    }

    const db = this.fs.db;
    const payRef = this.payments.doc(payment._id);
    const userRef = db.collection(COLLECTIONS.users).doc(payment.userId);

    const accessUntil = await db.runTransaction(async (tx) => {
      const [paySnap, userSnap] = await tx.getAll(payRef, userRef);
      if (!paySnap.exists || (paySnap.data() as Payment).status !== 'created') return null; // someone else got there first
      if (!userSnap.exists) throw new NotFoundException('User not found');

      const now = new Date();
      const paid: Record<string, any> = { status: 'paid', razorpayPaymentId: paymentId, paidAt: now, updatedAt: now };
      let until: Date | null = null;
      if (plan) {
        const user = hydrate<User>(userSnap);
        until = extendExpiry(user.subscriptionExpiresAt, plan.days);
        paid.accessUntil = until;
        tx.update(userRef, { subscriptionPlan: plan.id, subscriptionExpiresAt: until, updatedAt: now });
      }
      tx.update(payRef, paid);
      return until ?? new Date(0);
    });

    if (!accessUntil) return false;
    if (plan) this.logger.log(`Granted ${plan.id} to ${payment.userId} until ${accessUntil.toISOString()}`);
    return true;
  }

  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b || '');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  }

  // ───── Admin ─────

  async getRevenueStats() {
    const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const paid = await this.payments.findWhere([['status', '==', 'paid']], { select: ['amount', 'paidAt'] });

    const total = paid.reduce((sum, p) => sum + (p.amount || 0), 0);
    const recent = paid.filter((p) => p.paidAt && p.paidAt.getTime() >= since);
    return {
      totalRevenue: total,
      totalPayments: paid.length,
      revenueLast30Days: recent.reduce((sum, p) => sum + (p.amount || 0), 0),
      paymentsLast30Days: recent.length,
    };
  }
}
