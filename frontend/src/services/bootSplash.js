import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';

/*
 * Launch sequence in the Android app:
 *   1. the native splash (static Petal Bloom on the Rose Petal background) is held on screen
 *   2. as soon as this script runs, hideNativeSplash() lets it fade out
 *   3. underneath is the in-app splash from index.html (same artwork, same place, petals turning clockwise)
 *   4. hideBootSplash() removes that once the first real screen is ready
 * On the website only steps 3 and 4 exist.
 */

const native = Capacitor.isNativePlatform();

// In the Android app, keep the turning splash visible at least this long (counted from the first drawn frame).
const MIN_NATIVE_MS = 1200;
// Never leave it up forever, e.g. if the server is slow to wake up. The normal loading page takes over.
const HARD_CAP_MS = 10000;
// How long to wait for the page to draw its first frame before giving up on the minimum display time.
const FIRST_DRAW_WAIT_MS = 4000;
const FADE_MS = 400;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Resolves with the time of the first frame the page actually draws (requestAnimationFrame only fires once drawing starts).
let markDrawn;
const firstDraw = new Promise((resolve) => {
  markDrawn = resolve;
});

/* Releases the native splash. Safe to call anywhere: it does nothing in a browser or in an older APK without the plugin. */
export function hideNativeSplash() {
  requestAnimationFrame(() => requestAnimationFrame(() => markDrawn(performance.now())));
  if (!native || !Capacitor.isPluginAvailable('SplashScreen')) return;
  SplashScreen.hide().catch(() => {});
}

let hidden = false;

function removeSplash() {
  const el = document.getElementById('boot-splash');
  if (!el) return;
  el.classList.add('boot-hide');
  setTimeout(() => el.remove(), FADE_MS);
}

/* Removes the in-app splash from index.html once the first real screen is ready. */
export async function hideBootSplash() {
  if (hidden) return;
  hidden = true;

  if (native) {
    const drawnAt = await Promise.race([firstDraw, sleep(FIRST_DRAW_WAIT_MS)]);
    if (typeof drawnAt === 'number') {
      await sleep(Math.max(0, MIN_NATIVE_MS - (performance.now() - drawnAt)));
    }
  }
  removeSplash();
}

// Safety net: whatever happens, the splash goes away.
setTimeout(() => {
  hidden = true;
  removeSplash();
}, HARD_CAP_MS);
