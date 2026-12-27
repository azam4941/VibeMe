// Subscription helpers. Keep `needsSubscription` / `hasActiveSubscription` in sync with
// backend/src/common/subscription.constants.ts. The backend is the real gatekeeper (402 responses);
// these only decide which screen to show. Prices always come from GET /subscriptions/status.

/** Genders that use Vibloom for free. Everyone else needs an active subscription. */
export const FREE_GENDERS = ['woman'];

/** True inside the Play Store Android app, which is free for everyone (marker set in capacitor.config.json). */
export const isPlayApp = () => typeof navigator !== 'undefined' && navigator.userAgent.includes('VibloomPlay');

export function needsSubscription(user) {
  if (!user || user.freeAccess || isPlayApp()) return false;
  if (user.isAdmin) return false;
  return !FREE_GENDERS.includes(user.gender);
}

export function hasActiveSubscription(user) {
  if (!user?.subscriptionExpiresAt) return false;
  const expires = new Date(user.subscriptionExpiresAt).getTime();
  return !isNaN(expires) && expires > Date.now();
}

/** True when the user may use discovery, matches and chat right now. */
export function hasFullAccess(user) {
  return !needsSubscription(user) || hasActiveSubscription(user);
}

/**
 * Which welcome screen a brand-new account gets, using the same rule as the paywall above:
 *   'queen' – free to use, no subscription needed (women)
 *   'subscribe' – has to subscribe to see every detail (everyone else who is subject to the paywall: men and
 *                 non-binary people get the same gender-neutral wording)
 *   null    – exempt accounts (admins who are not women) get no welcome screen
 */
export function welcomeKind(user) {
  if (!user) return null;
  if (FREE_GENDERS.includes(user.gender)) return 'queen';
  return needsSubscription(user) ? 'subscribe' : null;
}

export const formatINR = (amount) => `₹${Number(amount).toLocaleString('en-IN')}`;

export function formatDate(value) {
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** What each plan works out to per week, e.g. 799 for 365 days -> 15.3. */
export const pricePerWeek = (plan) => (plan.price / plan.days) * 7;

/** Percentage saved versus buying the same number of days at the weekly price. */
export function savingsPercent(plan, weeklyPlan) {
  if (!weeklyPlan || plan.id === weeklyPlan.id) return 0;
  const full = weeklyPlan.price * (plan.days / weeklyPlan.days);
  return Math.max(0, Math.round((1 - plan.price / full) * 100));
}

const RAZORPAY_SRC = 'https://checkout.razorpay.com/v1/checkout.js';
let razorpayLoading = null;

/** Load Razorpay Checkout on demand, so only people who open the paywall download it. */
export function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (razorpayLoading) return razorpayLoading;

  razorpayLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = RAZORPAY_SRC;
    script.async = true;
    script.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error('Payment window failed to load')));
    script.onerror = () => reject(new Error('Could not load the payment window. Check your internet connection.'));
    document.head.appendChild(script);
  }).catch((err) => {
    razorpayLoading = null; // allow a retry
    throw err;
  });
  return razorpayLoading;
}
