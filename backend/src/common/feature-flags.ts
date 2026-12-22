/**
 * Voice and video calls are switched OFF unless the environment says CALLS_ENABLED=true.
 *
 * Why off: the app's fallback relay (TURN) server is unreachable, so calls only connect when the two phones can reach each
 * other directly. Turn this on again only after a working TURN service is set up (see the frontend's CallContext).
 * Read at call time (not at start-up) so tests and config changes take effect without a code change.
 */
export const callsEnabled = (): boolean => process.env.CALLS_ENABLED === 'true';
