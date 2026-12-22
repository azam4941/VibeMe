// Feature switches. Keep in step with the backend's CALLS_ENABLED setting (backend/src/common/feature-flags.ts).

/**
 * Voice and video calls are OFF: the relay (TURN) server the app falls back on is unreachable, so calls only connect when
 * both phones can reach each other directly. Hides every call button, the incoming-call popup and the call page.
 * Turn on again only after a working TURN service is in place (see CallContext.jsx).
 */
export const CALLS_ENABLED = false;
