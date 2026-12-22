// Approximate phone location, used only to put people who are close to you first in Discover.
//
// - In the Android app this uses @capacitor/geolocation with *coarse* accuracy (about a few km), so only
//   the ACCESS_COARSE_LOCATION permission is needed.
// - In a browser it falls back to navigator.geolocation.
// The server rounds whatever we send to about 1 km and never shows coordinates to other people.
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';

const isNative = () => Capacitor.isNativePlatform();

// Per-user, per-device choices kept in localStorage:
//  - opt-out: the person pressed "Stop using my location", so Discover must not quietly share it again;
//  - prompt dismissed: they pressed "Not now" on the Discover banner, so it must not nag.
const flagKey = (name, userId) => `vb_loc_${name}_${userId}`;
const readFlag = (name, userId) => {
  try { return !!userId && localStorage.getItem(flagKey(name, userId)) === '1'; } catch { return false; }
};
const writeFlag = (name, userId, on) => {
  if (!userId) return;
  try {
    if (on) localStorage.setItem(flagKey(name, userId), '1');
    else localStorage.removeItem(flagKey(name, userId));
  } catch { /* storage unavailable: the choice just won't persist */ }
};
export const isLocationOptedOut = (userId) => readFlag('optout', userId);
export const setLocationOptOut = (userId, on) => writeFlag('optout', userId, on);
export const isLocationPromptDismissed = (userId) => readFlag('dismissed', userId);
export const dismissLocationPrompt = (userId) => writeFlag('dismissed', userId, true);

/** False on old APKs that were built before the plugin was added, and on browsers without geolocation. */
export function locationSupported() {
  if (isNative()) return Capacitor.isPluginAvailable('Geolocation');
  return typeof navigator !== 'undefined' && !!navigator.geolocation;
}

/** 'granted' | 'denied' | 'prompt' | 'unsupported' — never prompts. */
export async function locationPermission() {
  if (!locationSupported()) return 'unsupported';
  try {
    if (isNative()) {
      const res = await Geolocation.checkPermissions();
      const state = res.coarseLocation || res.location;
      return state === 'granted' || state === 'denied' ? state : 'prompt';
    }
    if (navigator.permissions?.query) {
      const res = await navigator.permissions.query({ name: 'geolocation' });
      return res.state === 'granted' || res.state === 'denied' ? res.state : 'prompt';
    }
  } catch {
    /* fall through */
  }
  return 'prompt';
}

/**
 * Current approximate position as { latitude, longitude }. With `ask` true it shows the system permission
 * prompt when needed; with `ask` false it returns null unless permission was already granted.
 * Resolves null on denial, timeout or any error, so callers never have to catch.
 */
export async function getApproxPosition({ ask = false } = {}) {
  try {
    const permission = await locationPermission();
    if (permission === 'unsupported' || permission === 'denied') return null;

    if (isNative()) {
      if (permission !== 'granted') {
        if (!ask) return null;
        const res = await Geolocation.requestPermissions({ permissions: ['coarseLocation'] });
        if ((res.coarseLocation || res.location) !== 'granted') return null;
      }
      const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
      return { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
    }

    if (permission !== 'granted' && !ask) return null;
    return await new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
      );
    });
  } catch {
    return null;
  }
}
