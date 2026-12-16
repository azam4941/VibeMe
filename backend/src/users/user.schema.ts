import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { GENDERS, RELATIONSHIP_GOALS, MAX_PHOTOS } from '../common/dating.constants';

export type UserDocument = User & Document;

/** Tracks blocked users for safety */
@Schema({ _id: false })
export class BlockedEntry {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ default: '' })
  reason: string;

  @Prop({ type: Date, default: Date.now })
  blockedAt: Date;
}

export const BlockedEntrySchema = SchemaFactory.createForClass(BlockedEntry);

@Schema({ timestamps: true })
export class User {
  // ───── Identity ─────
  @Prop({ required: true, unique: true, index: true })
  phoneNumber: string;

  @Prop({ required: true, minlength: 2, maxlength: 50 })
  name: string;

  @Prop({ default: '', maxlength: 500 })
  bio: string;

  // ───── Dating profile ─────
  @Prop({ default: '', enum: ['', ...GENDERS] })
  gender: string;

  /** Date of birth. Only the derived age is ever shown to other users. */
  @Prop({ type: Date })
  dateOfBirth: Date;

  /** Which genders this user wants to see (and be seen by). */
  @Prop({ type: [{ type: String, enum: GENDERS }], default: [] })
  interestedIn: string[];

  @Prop({ default: '', enum: ['', ...RELATIONSHIP_GOALS] })
  lookingFor: string;

  @Prop({ type: [String], default: [], validate: { validator: (v: string[]) => v.length <= 10, message: 'Max 10 interests allowed' } })
  interests: string[];

  /** City / area shown on the profile card. */
  @Prop({ default: '' })
  location: string;

  // ───── Photos ─────
  /** Primary photo (always equal to photos[0] when photos exist). */
  @Prop({ default: '' })
  profilePhoto: string;

  @Prop({ type: [String], default: [], validate: { validator: (v: string[]) => v.length <= MAX_PHOTOS, message: `Max ${MAX_PHOTOS} photos allowed` } })
  photos: string[];

  // ───── Verification ─────
  @Prop({ default: false })
  isVerified: boolean;

  @Prop({ default: 'none', enum: ['none', 'pending', 'verified', 'rejected'] })
  verificationStatus: string;

  @Prop({ default: '' })
  idPhotoUrl: string; // for KYC/Identity check

  @Prop({ default: false })
  isAdmin: boolean;

  @Prop({ default: false })
  isBlocked: boolean;

  @Prop({ default: '' })
  blockReason: string;

  // ───── Subscription (required for men, free for women; see common/subscription.constants.ts) ─────
  /** Plan id of the most recent purchase. */
  @Prop({ default: '' })
  subscriptionPlan: string;

  /** Access to paid features lasts until this moment. */
  @Prop({ type: Date })
  subscriptionExpiresAt: Date;

  // ───── Account Status ─────
  @Prop({ default: 'active', enum: ['active', 'paused', 'deleted'] })
  accountStatus: string;

  @Prop({ type: Date })
  pausedAt: Date;

  @Prop({ type: Date })
  deletedAt: Date;

  @Prop({ default: 'offline', enum: ['online', 'busy', 'offline'] })
  currentStatus: string;

  // ───── Safety ─────
  @Prop({ type: [BlockedEntrySchema], default: [] })
  blockedUsers: BlockedEntry[];

  @Prop({ default: 0 })
  reportCount: number; // how many times this user has been reported

  @Prop({ type: Date })
  lastActiveAt: Date;

  @Prop({ default: '' })
  fcmToken: string;
}

export const UserSchema = SchemaFactory.createForClass(User);

// Indexes for the discovery deck
UserSchema.index({ accountStatus: 1, isBlocked: 1, gender: 1, interestedIn: 1, dateOfBirth: 1 });
UserSchema.index({ lastActiveAt: -1 });
UserSchema.index({ interests: 1 });
