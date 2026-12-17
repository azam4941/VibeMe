/** One user's decision about another user. Stored under the id "<from>_<to>", so there is at most one per pair. */
export interface Swipe {
  from: string;
  to: string;
  action: 'like' | 'pass';
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * Created when two users have liked each other. Chatting is only possible between matched users.
 * Stored under the id `pairKey`, so concurrent mutual likes can only ever create one match.
 */
export interface Match {
  users: string[];
  pairKey: string;
  roomId?: string;
  isActive: boolean;
  unmatchedBy?: string;
  unmatchedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Order-independent id for a pair of users. Also used as the id of the pair's chat room. */
export function makePairKey(a: string, b: string): string {
  return [a, b].sort().join('_');
}

export function swipeId(from: string, to: string): string {
  return `${from}_${to}`;
}
