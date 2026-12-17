/**
 * One subscription purchase: created when the checkout order is opened, 'paid' once verified.
 * Stored under the Razorpay order id, so an order can only ever have one record and one payment applied to it.
 */
export interface Payment {
  userId: string;
  planId: string;
  /** Amount in whole rupees, copied from the server-side plan at order time. */
  amount: number;
  currency: string;
  razorpayOrderId: string;
  /** Only set once the payment is verified. */
  razorpayPaymentId?: string;
  status: 'created' | 'paid';
  paidAt?: Date;
  /** When the user's access ends as a result of this purchase. */
  accessUntil?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}
