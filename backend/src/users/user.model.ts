import { Doc } from '../firestore/firestore.service';

/** Tracks blocked users for safety */
export interface BlockedEntry {
  userId: string;
  reason: string;
  blockedAt: Date;
}

export interface User {
  // ───── Identity ─────
  /** Set for accounts that signed in with a phone number. Accounts created through Google sign-in have none. */
  phoneNumber?: string;
  /** Lower-cased. Set for accounts created through Google sign-in; never shown to other users. */
  email?: string;
  name: string;
  bio: string;

  // ───── Dating profile ─────
  gender: string;
  /** Date of birth. Only the derived age is ever shown to other users. */
  dateOfBirth?: Date | null;
  /** Which genders this user wants to see (and be seen by). */
  interestedIn: string[];
  lookingFor: string;
  interests: string[];
  /** City / area shown on the profile card. */
  location: string;
  /**
   * Approximate position shared by the person's phone (rounded to about 1 km on the server). Used ONLY to put nearby
   * people first in Discover. Never sent to other users: they get a coarse "Within 10 km" label (see common/geo.ts).
   */
  geoLat?: number | null;
  geoLng?: number | null;
  geoUpdatedAt?: Date | null;

  // ───── Photos ─────
  /** Primary photo (always equal to the first gallery photo). Stored on the user document for fast cards. */
  profilePhoto: string;
  /** How many gallery photos exist in the `userPhotos` collection. */
  photoCount: number;
  /** True when an ID photo for verification is stored in `userPhotos`. */
  hasIdPhoto: boolean;
  /** Not stored on the user document: attached to API responses that need the full gallery. */
  photos?: string[];
  /** Not stored on the user document: attached for admins reviewing a verification request. */
  idPhotoUrl?: string;

  // ───── Verification ─────
  isVerified: boolean;
  /** Set by the seed scripts on made-up profiles. Shown as "Sample profile"; they cannot be liked. */
  isDemoProfile?: boolean;
  verificationStatus: string; // none | pending | verified | rejected
  isAdmin: boolean;
  isBlocked: boolean;
  blockReason: string;

  // ───── Subscription (required for men, free for women; see common/subscription.constants.ts) ─────
  /** Plan id of the most recent purchase. */
  subscriptionPlan: string;
  /** Access to paid features lasts until this moment. */
  subscriptionExpiresAt?: Date | null;

  /** Set once the person has used the free Play Store app: they are never asked to subscribe. */
  freeAccess?: boolean;

  // ───── Account Status ─────
  accountStatus: string; // active | paused | deleted
  pausedAt?: Date | null;
  deletedAt?: Date | null;
  currentStatus: string; // online | busy | offline

  // ───── Safety ─────
  blockedUsers: BlockedEntry[];
  reportCount: number;
  lastActiveAt?: Date;
  fcmToken: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export type UserDoc = Doc<User>;

/** Applied when a user is created (what the Mongoose schema defaults used to do). */
export const USER_DEFAULTS = {
  bio: '',
  gender: '',
  interestedIn: [] as string[],
  lookingFor: '',
  interests: [] as string[],
  location: '',
  profilePhoto: '',
  photoCount: 0,
  hasIdPhoto: false,
  isVerified: false,
  verificationStatus: 'none',
  isAdmin: false,
  isBlocked: false,
  blockReason: '',
  subscriptionPlan: '',
  accountStatus: 'active',
  currentStatus: 'offline',
  blockedUsers: [] as BlockedEntry[],
  reportCount: 0,
  fcmToken: '',
};

/** One stored photo: a gallery slot (`<userId>_0` … `<userId>_5`) or the ID photo (`<userId>_id`). */
export interface PhotoDoc {
  userId: string;
  data: string;
  index?: number;
}
