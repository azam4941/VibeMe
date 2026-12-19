import { Capacitor, registerPlugin } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';

/*
 * Launch sequence: the PetaloMe flower makes ONE clockwise turn, then the app opens.
 *
 * Android 12 and newer
 *   The system launch splash (drawable-v31/splash_icon_animated.xml) turns the flower once, starting the moment
 *   the user taps the icon. hideNativeSplash() keeps that splash up until the turn is finished (asking
 *   LaunchTimingPlugin how long ago the launch began), then lets it fade out over the in-app splash from
 *   index.html, which just shows the upright flower. hideBootSplash() removes that once the first real screen is ready.
 * Older Android, older APKs, and the website
 *   Nothing turns natively, so the in-app splash makes the single turn itself (the boot-spin class in index.html).
 *   In the Android app the first real screen waits until that turn is done.
 */

const native = Capacitor.isNativePlatform();
const LaunchTiming = registerPlugin('LaunchTiming');

// One turn of the flower: keep these in step with index.html (animation: 1s) and splash_icon_animated.xml (1000 ms).
const SPIN_MS = 1000;
// A short rest on the upright flower after the turn, before the app opens.
const REST_MS = 100;
// Android 12 is API 31: from there the system splash does the turn itself.
const NATIVE_SPIN_SDK = 31;
// Never leave the splash up forever, e.g. if the server is slow to wake up. The normal loading page takes over.
const HARD_CAP_MS = 10000;
const FADE_MS = 400;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Resolves once the flower has finished its single turn (wherever it was turned).
let spinFinished;
const spinGate = new Promise((resolve) => {
  spinFinished = resolve;
});

/* The in-app splash makes its own single turn. On the website nothing waits for it. */
function startPageSpin() {
  const el = document.getElementById('boot-splash');
  if (el) el.classList.add('boot-spin');
  if (native) setTimeout(spinFinished, SPIN_MS + REST_MS);
  else spinFinished();
}

/* On Android 12+: wait for the system splash's turn to finish, then release it. */
async function releaseNativeSplash() {
  let turnedNatively = false;
  let waitMs = 0;
  if (Capacitor.isPluginAvailable('LaunchTiming')) {
    try {
      const { sdk, sinceProcessStartMs } = await LaunchTiming.elapsed();
      if (sdk >= NATIVE_SPIN_SDK && sinceProcessStartMs >= 0) {
        turnedNatively = true;
        waitMs = Math.max(0, SPIN_MS + REST_MS - sinceProcessStartMs);
      }
    } catch {
      // No timing information: let the in-app splash make the turn instead.
    }
  }
  if (waitMs > 0) await sleep(waitMs);
  if (turnedNatively) spinFinished();
  else startPageSpin();
  SplashScreen.hide().catch(() => {});
}

/* Call once, as soon as the page's script runs. Safe anywhere: in a browser or an APK without the plugins it just
   starts the in-app turn. */
export function hideNativeSplash() {
  if (!native || !Capacitor.isPluginAvailable('SplashScreen')) {
    startPageSpin();
    return;
  }
  releaseNativeSplash();
}

let hidden = false;

function removeSplash() {
  const el = document.getElementById('boot-splash');
  if (!el) return;
  el.classList.add('boot-hide');
  setTimeout(() => el.remove(), FADE_MS);
}

/* Removes the in-app splash from index.html once the first real screen is ready (and, in the app, the turn is done). */
export async function hideBootSplash() {
  if (hidden) return;
  hidden = true;

  if (native) await Promise.race([spinGate, sleep(HARD_CAP_MS)]);
  removeSplash();
}

// Safety net: whatever happens, the splash goes away.
setTimeout(() => {
  hidden = true;
  removeSplash();
}, HARD_CAP_MS);
