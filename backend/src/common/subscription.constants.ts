/**
 * Subscription pricing and access rules.
 *
 * This is the single source of truth for prices: the client only ever sends a plan id, and the order
 * amount is always taken from here. Keep the access rules in sync with `needsSubscription` in the
 * frontend (src/utils/subscription.js).
 */

export interface SubscriptionPlan {
  id: string;
  label: string;
  /** Price in whole rupees (INR). */
  price: number;
  /** How many days of access one purchase adds. */
  days: number;
}

export const SUBSCRIPTION_CURRENCY = 'INR';

export const SUBSCRIPTION_PLANS: readonly SubscriptionPlan[] = [
  { id: 'weekly', label: '1 Week', price: 59, days: 7 },
  { id: 'monthly', label: '1 Month', price: 199, days: 30 },
  { id: 'quarterly', label: '3 Months', price: 399, days: 90 },
  { id: 'yearly', label: '1 Year', price: 799, days: 365 },
];

export const SUBSCRIPTION_PLAN_IDS: string[] = SUBSCRIPTION_PLANS.map(p => p.id);

/**
 * Genders that use the app for free. Everyone else (and admins are exempt below) needs an active
 * subscription. Non-binary users are NOT free by default; add 'nonbinary' here to change that.
 */
export const FREE_GENDERS: readonly string[] = ['woman'];

/**
 * What an account without a subscription sees instead of a person's name. Those accounts can browse, but every
 * profile is shown blurred and nameless (see `toLockedCard` in UsersService) until they subscribe.
 */
export const LOCKED_NAME = 'Someone';

const DAY_MS = 24 * 60 * 60 * 1000;

export function getPlan(planId: string): SubscriptionPlan | undefined {
  return SUBSCRIPTION_PLANS.find(p => p.id === planId);
}

/**
 * Does this account have to hold a subscription for full access? Without one it can still browse, but sees blurred,
 * nameless profiles and cannot like, pass, see who liked it, or chat.
 */
export function requiresSubscription(user: any): boolean {
  if (!user) return true;
  if (user.isAdmin || user.freeAccess) return false;
  return !FREE_GENDERS.includes(user.gender);
}

export function hasActiveSubscription(user: any, now: Date = new Date()): boolean {
  if (!user?.subscriptionExpiresAt) return false;
  const expires = new Date(user.subscriptionExpiresAt).getTime();
  return !isNaN(expires) && expires > now.getTime();
}

/** True when the user may use the paid features right now. */
export function hasFullAccess(user: any, now: Date = new Date()): boolean {
  return !requiresSubscription(user) || hasActiveSubscription(user, now);
}

/**
 * The new expiry after buying `days` more days. Time left on a running subscription is kept, so
 * renewing early never wastes paid time.
 */
export function extendExpiry(currentExpiry: Date | string | null | undefined, days: number, now: Date = new Date()): Date {
  const current = currentExpiry ? new Date(currentExpiry).getTime() : 0;
  const base = !isNaN(current) && current > now.getTime() ? current : now.getTime();
  return new Date(base + days * DAY_MS);
}

export function daysLeft(expiry: Date | string | null | undefined, now: Date = new Date()): number {
  if (!expiry) return 0;
  const ms = new Date(expiry).getTime() - now.getTime();
  return ms > 0 ? Math.ceil(ms / DAY_MS) : 0;
}
