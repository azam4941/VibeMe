import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

/** One user's decision about another user. At most one per (from, to) pair. */
export type SwipeDocument = Swipe & Document;

@Schema({ timestamps: true })
export class Swipe {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  from: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  to: Types.ObjectId;

  @Prop({ required: true, enum: ['like', 'pass'] })
  action: string;
}

export const SwipeSchema = SchemaFactory.createForClass(Swipe);
SwipeSchema.index({ from: 1, to: 1 }, { unique: true });
SwipeSchema.index({ to: 1, from: 1, action: 1 });

// ────────────────────────────────────────

/** Created when two users have liked each other. Chatting is only possible between matched users. */
export type MatchDocument = Match & Document;

@Schema({ timestamps: true })
export class Match {
  @Prop({ type: [Types.ObjectId], ref: 'User', required: true })
  users: Types.ObjectId[];

  /** Sorted "idA_idB" string; the unique index makes concurrent mutual likes create exactly one match. */
  @Prop({ required: true, unique: true })
  pairKey: string;

  @Prop({ type: Types.ObjectId, ref: 'ChatRoom' })
  roomId: Types.ObjectId;

  @Prop({ default: true })
  isActive: boolean;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  unmatchedBy: Types.ObjectId;

  @Prop({ type: Date })
  unmatchedAt: Date;
}

export const MatchSchema = SchemaFactory.createForClass(Match);
MatchSchema.index({ users: 1, isActive: 1 });

export function makePairKey(a: string, b: string): string {
  return [a, b].sort().join('_');
}
