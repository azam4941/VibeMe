/**
 * Voice and video calls are ON unless the environment says CALLS_ENABLED=false.
 *
 * Known limit: the fallback relay (TURN) server listed in the frontend's CallContext is unreachable, so a call only
 * connects when the two phones can reach each other directly. Some mobile networks will fail until a working TURN
 * service replaces it.
 */
export const callsEnabled = (): boolean => process.env.CALLS_ENABLED !== 'false';
