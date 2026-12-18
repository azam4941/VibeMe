import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Sparkles, X } from 'lucide-react';
import {
  BUILD_ID, isNative, markAppReady, fetchLatestVersion, isNewer, downloadAndQueue, restartInto,
} from '../services/liveUpdate';
import './UpdateBanner.css';

const FIRST_CHECK_DELAY_MS = 3000;
const CHECK_EVERY_MS = 15 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000; // resume/visibility events can fire in bursts

/**
 * Checks whether a newer version of the app has been deployed and offers it.
 *  - Website: "Refresh" reloads the page.
 *  - Android app: the new bundle is downloaded quietly and queued for the next start;
 *    "Restart now" switches to it immediately.
 * It also tells the native side that this bundle started correctly (otherwise the app rolls back).
 */
const UpdateBanner = () => {
  const [update, setUpdate] = useState(null); // { bundleId?: string } once a newer version is ready
  const [dismissed, setDismissed] = useState(false);
  const busyRef = useRef(false);
  const lastCheckRef = useRef(0);
  const readyRef = useRef(false);

  const check = useCallback(async () => {
    if (import.meta.env.DEV || readyRef.current || busyRef.current) return;
    if (Date.now() - lastCheckRef.current < MIN_GAP_MS) return;
    busyRef.current = true;
    lastCheckRef.current = Date.now();
    try {
      const latest = await fetchLatestVersion();
      if (!isNewer(latest)) return;
      const bundleId = isNative() ? await downloadAndQueue(latest) : undefined;
      readyRef.current = true;
      setUpdate({ bundleId });
    } catch (err) {
      console.warn('[live-update] could not prepare the update:', err?.message || err);
    } finally {
      busyRef.current = false;
    }
  }, []);

  useEffect(() => {
    console.log('[PetaloMe] build', BUILD_ID);
    markAppReady();

    const first = setTimeout(check, FIRST_CHECK_DELAY_MS);
    const timer = setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    let resumeHandle;
    if (isNative()) {
      CapApp.addListener('resume', check).then((h) => { resumeHandle = h; }).catch(() => {});
    }
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      resumeHandle?.remove();
    };
  }, [check]);

  if (!update || dismissed) return null;

  const native = isNative();
  const apply = () => {
    if (native) restartInto(update.bundleId).catch((err) => console.warn('[live-update] restart failed:', err?.message || err));
    else window.location.reload();
  };

  return (
    <div className="update-banner" role="status">
      <span className="ub-icon"><Sparkles size={18} /></span>
      <div className="ub-text">
        <strong>A new version is ready</strong>
        <span>{native ? 'It opens automatically next time you reopen the app.' : 'Refresh to get the latest version.'}</span>
      </div>
      <button type="button" className="ub-btn" onClick={apply}>{native ? 'Restart now' : 'Refresh'}</button>
      <button type="button" className="ub-close" aria-label="Dismiss" onClick={() => setDismissed(true)}><X size={16} /></button>
    </div>
  );
};

export default UpdateBanner;
