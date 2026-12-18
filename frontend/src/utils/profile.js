// Shared dating-profile helpers. Keep the option lists and `isProfileComplete` in sync with
// backend/src/common/dating.constants.ts.

export const MIN_AGE = 18;
export const MAX_AGE = 99;
export const MAX_PHOTOS = 6;

export const GENDER_OPTIONS = [
  { value: 'man', label: 'Man' },
  { value: 'woman', label: 'Woman' },
  { value: 'nonbinary', label: 'Non-binary' },
];

export const INTERESTED_IN_OPTIONS = [
  { value: 'woman', label: 'Women' },
  { value: 'man', label: 'Men' },
  { value: 'nonbinary', label: 'Non-binary people' },
];

export const GOAL_OPTIONS = [
  { value: 'long-term', label: 'Long-term relationship' },
  { value: 'short-term', label: 'Short-term dating' },
  { value: 'friendship', label: 'New friends' },
  { value: 'casual', label: 'Something casual' },
  { value: 'not-sure', label: 'Not sure yet' },
];

export const INTEREST_OPTIONS = [
  'Travel', 'Music', 'Movies', 'Fitness', 'Cooking', 'Photography', 'Reading', 'Gaming',
  'Art', 'Dancing', 'Hiking', 'Foodie', 'Yoga', 'Pets', 'Fashion', 'Technology',
  'Sports', 'Writing', 'Coffee', 'Nightlife', 'Meditation', 'Languages', 'Cricket', 'Road trips',
];

export const goalLabel = (value) => GOAL_OPTIONS.find((g) => g.value === value)?.label || '';

/** Whole years since `dob` (Date or ISO string), or null when missing/invalid. */
export function calculateAge(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) age--;
  return age;
}

/** YYYY-MM-DD from a stored date, for the date-of-birth boxes. */
export function toDateInputValue(dob) {
  if (!dob) return '';
  const d = new Date(dob);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Work out what the three date-of-birth boxes currently hold.
 *   empty   – nothing typed
 *   partial – something is still missing
 *   invalid – all filled in but not a real calendar date (e.g. 31/02/1999)
 *   valid   – a real date; `iso` is YYYY-MM-DD
 */
export function evaluateDob({ d, m, y }) {
  if (!d && !m && !y) return { status: 'empty', iso: '' };
  if (!d || !m || y.length < 4) return { status: 'partial', iso: '' };
  const day = Number(d);
  const month = Number(m);
  const year = Number(y);
  const date = new Date(year, month - 1, day);
  const real =
    year >= 1900 &&
    month >= 1 && month <= 12 &&
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  return real ? { status: 'valid', iso: `${y}-${pad2(month)}-${pad2(day)}` } : { status: 'invalid', iso: '' };
}

/** Latest selectable date of birth (today minus 18 years) as YYYY-MM-DD. */
export function maxDobForAdult() {
  const d = new Date();
  d.setFullYear(d.getFullYear() - MIN_AGE);
  return d.toISOString().slice(0, 10);
}

/** A profile is ready for discovery/matching once it has the basics. */
export function isProfileComplete(user) {
  if (!user) return false;
  const age = calculateAge(user.dateOfBirth);
  return !!(
    user.name &&
    user.name !== 'New User' &&
    GENDER_OPTIONS.some((g) => g.value === user.gender) &&
    age !== null && age >= MIN_AGE &&
    Array.isArray(user.interestedIn) && user.interestedIn.length > 0 &&
    user.profilePhoto
  );
}

export const getInitials = (name) =>
  name ? name.split(' ').map((w) => w[0]).join('').toUpperCase().slice(0, 2) : '??';

// Must match the `reason` enum accepted by POST /reports.
export const REPORT_REASONS = [
  { value: 'fake_profile', label: 'Fake profile or catfishing' },
  { value: 'inappropriate_content', label: 'Inappropriate photos or content' },
  { value: 'harassment', label: 'Harassment or abusive behaviour' },
  { value: 'scam', label: 'Scam or asking for money' },
  { value: 'spam', label: 'Spam' },
  { value: 'underage', label: 'Appears to be under 18' },
  { value: 'other', label: 'Something else' },
];
