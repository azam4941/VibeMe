// Live updates: lets people use a new deploy without reinstalling the Android app.
//
// How it works
//  1. Every build writes /version.json (see liveUpdateFiles in vite.config.js) and app-bundle.zip.
//  2. The running app compares its own build id with the one in /version.json.
//  3. Website: a newer id means "reload the page". Android app: the new bundle is downloaded in the
//     background and queued to start on the next launch (or switching away from the app); the user
//     can also restart into it straight away.
// The files come from our own static host. The plugin's cloud service is switched off in capacitor.config.json.
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

// eslint-disable-next-line no-undef
export const BUILD_ID = __APP_BUILD_ID__;

// Where the Android app looks for updates (it has no website origin of its own).
const SITE_URL = (import.meta.env.VITE_SITE_URL || 'https://vibeme-frontend.onrender.com').replace(/\/$/, '');

export const isNative = () => Capacitor.isNativePlatform();
const base = () => (isNative() ? SITE_URL : '');

/** Tell the native side this bundle started fine; without it the app rolls back to the previous bundle. */
export async function markAppReady() {
  if (!isNative()) return;
  try {
    await CapacitorUpdater.notifyAppReady();
  } catch (err) {
    console.warn('[live-update] notifyAppReady failed:', err?.message || err);
  }
}

/** The latest deployed version, or null when it can't be read (offline, wrong response, ...). */
export async function fetchLatestVersion() {
  const url = `${base()}/version.json?t=${Date.now()}`;
  try {
    let data;
    if (isNative()) {
      // Native HTTP: no browser cross-origin rules between the app and the website.
      const res = await CapacitorHttp.get({ url, headers: { 'Cache-Control': 'no-cache' } });
      if (res.status !== 200) return null;
      data = res.data;
    } else {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return null;
      data = await res.json();
    }
    if (typeof data === 'string') data = JSON.parse(data);
    // The site falls back to index.html for unknown paths, so insist on the shape we expect.
    if (!data || typeof data.version !== 'string' || !data.version) return null;
    return data;
  } catch {
    return null;
  }
}

export const isNewer = (latest) => !!latest && latest.version !== BUILD_ID;

/**
 * Android only: make sure the newest bundle is on the phone and queued for the next start.
 * Returns the bundle id to restart into.
 */
export async function downloadAndQueue(latest) {
  const { bundles } = await CapacitorUpdater.list();
  let bundle = bundles.find((b) => b.version === latest.version && b.status !== 'error');
  if (!bundle) {
    bundle = await CapacitorUpdater.download({
      url: `${SITE_URL}/${latest.bundleUrl || 'app-bundle.zip'}`,
      version: latest.version,
      ...(latest.checksum ? { checksum: latest.checksum } : {}),
    });
  }
  await CapacitorUpdater.next({ id: bundle.id });
  return bundle.id;
}

/** Android only: restart the app right now into the downloaded bundle. */
export function restartInto(bundleId) {
  return CapacitorUpdater.set({ id: bundleId });
}
