/** Shared dating-profile constants, used by the schema, DTOs, services and /discover options. */

export const GENDERS = ['man', 'woman', 'nonbinary'] as const;
export type Gender = (typeof GENDERS)[number];

export const RELATIONSHIP_GOALS = ['long-term', 'short-term', 'friendship', 'casual', 'not-sure'] as const;
export type RelationshipGoal = (typeof RELATIONSHIP_GOALS)[number];

export const MIN_AGE = 18;
export const MAX_AGE = 99;
export const MAX_PHOTOS = 6;

export const INTEREST_OPTIONS = [
  'Travel', 'Music', 'Movies', 'Fitness', 'Cooking', 'Photography', 'Reading', 'Gaming',
  'Art', 'Dancing', 'Hiking', 'Foodie', 'Yoga', 'Pets', 'Fashion', 'Technology',
  'Sports', 'Writing', 'Coffee', 'Nightlife', 'Meditation', 'Languages', 'Cricket', 'Road trips',
];

/** Whole years between `dob` and `now`, or null if `dob` is missing/invalid. */
export function calculateAge(dob: Date | string | null | undefined, now: Date = new Date()): number | null {
  if (!dob) return null;
  const d = new Date(dob);
  if (isNaN(d.getTime())) return null;
  let age = now.getFullYear() - d.getFullYear();
  const beforeBirthday =
    now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate());
  if (beforeBirthday) age--;
  return age;
}

/**
 * A profile can take part in discovery/matching only when it has the basics a dating app needs.
 * Keep this in sync with `isProfileComplete` in the frontend (src/utils/profile.js).
 */
export function isProfileComplete(user: any): boolean {
  if (!user) return false;
  const age = calculateAge(user.dateOfBirth);
  return !!(
    user.name &&
    user.name !== 'New User' &&
    GENDERS.includes(user.gender) &&
    age !== null &&
    age >= MIN_AGE &&
    Array.isArray(user.interestedIn) &&
    user.interestedIn.length > 0 &&
    user.profilePhoto
  );
}
