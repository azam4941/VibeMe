// Feature switches. Keep in step with the backend's CALLS_ENABLED setting (backend/src/common/feature-flags.ts).

/**
 * Voice and video calls. Known limit: the fallback relay (TURN) server in CallContext.jsx is unreachable, so calls only
 * connect when the two phones can reach each other directly, until a working TURN service replaces it.
 */
export const CALLS_ENABLED = true;
