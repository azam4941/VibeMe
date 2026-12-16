import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import axios from 'axios';
import * as crypto from 'crypto';
import { Payment, PaymentDocument } from './payment.schema';
import { UsersService } from '../users/users.service';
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

  constructor(
    @InjectModel(Payment.name) private paymentModel: Model<PaymentDocument>,
    private usersService: UsersService,
  ) {}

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

    await this.paymentModel.create({
      userId: new Types.ObjectId(userId),
      planId: plan.id,
      amount: plan.price,
      currency: SUBSCRIPTION_CURRENCY,
      razorpayOrderId: orderId,
      status: 'created',
    });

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

    const payment = await this.paymentModel.findOne({
      razorpayOrderId: orderId,
      userId: new Types.ObjectId(userId),
    });
    if (!payment) throw new NotFoundException('Payment order not found');

    await this.settlePayment(payment, paymentId);

    const user = await this.usersService.findById(userId);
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

    const payment = await this.paymentModel.findOne({ razorpayOrderId: orderId });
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
   * race each other: the status flip is atomic, so only one caller wins and the other is a no-op.
   * Returns true when this call granted access.
   */
  private async settlePayment(payment: PaymentDocument, paymentId: string): Promise<boolean> {
    if (payment.status !== 'created') return false;

    const claimed = await this.paymentModel.findOneAndUpdate(
      { _id: payment._id, status: 'created' },
      { $set: { status: 'paid', razorpayPaymentId: paymentId, paidAt: new Date() } },
      { new: true },
    );
    if (!claimed) return false;

    try {
      await this.grantAccess(String(claimed.userId), claimed);
    } catch (err) {
      // Could not update the user (e.g. database error). Release the claim so a retry (the app's verify
      // call or Razorpay's webhook retry) can try again instead of leaving a paid order with no access.
      await this.paymentModel.updateOne(
        { _id: claimed._id },
        { $set: { status: 'created' }, $unset: { paidAt: 1, razorpayPaymentId: 1 } },
      );
      throw err;
    }
    return true;
  }

  private async grantAccess(userId: string, payment: PaymentDocument) {
    const plan = getPlan(payment.planId);
    if (!plan) {
      this.logger.error(`Paid order ${payment.razorpayOrderId} references unknown plan "${payment.planId}"`);
      return;
    }
    const user = await this.usersService.findById(userId);
    const accessUntil = extendExpiry(user.subscriptionExpiresAt, plan.days);
    await this.usersService.update(userId, { subscriptionPlan: plan.id, subscriptionExpiresAt: accessUntil } as any);
    this.logger.log(`Granted ${plan.id} to ${userId} until ${accessUntil.toISOString()}`);
    // Bookkeeping only: the user already has access, so a failure here must not undo or repeat the grant.
    await this.paymentModel
      .updateOne({ _id: payment._id }, { $set: { accessUntil } })
      .catch((err) => this.logger.warn(`Could not record accessUntil for ${payment.razorpayOrderId}: ${err.message}`));
  }

  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b || '');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  }

  // ───── Admin ─────

  async getRevenueStats() {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const sum = (match: Record<string, any>) =>
      this.paymentModel.aggregate([
        { $match: { status: 'paid', ...match } },
        { $group: { _id: null, revenue: { $sum: '$amount' }, payments: { $sum: 1 } } },
      ]);

    const [allTime, last30] = await Promise.all([sum({}), sum({ paidAt: { $gte: since } })]);
    return {
      totalRevenue: allTime[0]?.revenue || 0,
      totalPayments: allTime[0]?.payments || 0,
      revenueLast30Days: last30[0]?.revenue || 0,
      paymentsLast30Days: last30[0]?.payments || 0,
    };
  }
}
