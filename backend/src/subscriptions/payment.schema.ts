import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { SUBSCRIPTION_PLAN_IDS } from '../common/subscription.constants';

export type PaymentDocument = Payment & Document;

/** One subscription purchase: created when the checkout order is opened, 'paid' once verified. */
@Schema({ timestamps: true })
export class Payment {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true, enum: SUBSCRIPTION_PLAN_IDS })
  planId: string;

  /** Amount in whole rupees, copied from the server-side plan at order time. */
  @Prop({ required: true })
  amount: number;

  @Prop({ default: 'INR' })
  currency: string;

  @Prop({ required: true, unique: true })
  razorpayOrderId: string;

  /** Only set once the payment is verified; unique so one payment can never be applied twice. */
  @Prop({ unique: true, sparse: true })
  razorpayPaymentId: string;

  @Prop({ default: 'created', enum: ['created', 'paid'], index: true })
  status: string;

  @Prop({ type: Date })
  paidAt: Date;

  /** When the user's access ends as a result of this purchase. */
  @Prop({ type: Date })
  accessUntil: Date;
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);
