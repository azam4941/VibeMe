import { Logger } from '@nestjs/common';
import * as crypto from 'crypto';

/**
 * Blurred stand-in for a profile photo, shown to accounts that have not subscribed yet.
 *
 * The blur happens HERE, on the server, so the real photo never reaches a locked user's phone (a CSS blur on the
 * client would still leave the sharp image in the network response). The result is tiny on purpose: 48x64 pixels,
 * which the app stretches to fill the card, so it also keeps those responses small.
 *
 * Only photos stored in the database as `data:image/...;base64,...` are blurred. Anything else (an http(s) URL, a
 * relative path) is NOT fetched, because a user can store any string as a photo and fetching it from the server
 * would let them make the server call internal addresses. Those, and any photo that cannot be blurred, come back
 * as '' so the app shows a plain placeholder. The real photo is never returned as a fallback.
 */

const logger = new Logger('PhotoBlur');

const BLUR_WIDTH = 48;
const BLUR_HEIGHT = 64;
const BLUR_SIGMA = 2;
const JPEG_QUALITY = 50;

const DATA_URL = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/i;

/** Blurred photos already made, keyed by a hash of the original, so a busy deck is not re-processed on every request. */
const CACHE_MAX = 500;
const cache = new Map<string, string>();

let sharpLib: any;
let sharpUnavailable = false;

/** sharp is loaded on first use, so a machine where it cannot load only loses the blur (placeholders appear), not the whole API. */
function loadSharp(): any {
  if (sharpLib) return sharpLib;
  if (sharpUnavailable) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    sharpLib = require('sharp');
    return sharpLib;
  } catch (err: any) {
    sharpUnavailable = true;
    logger.error(`sharp could not be loaded; locked users will see placeholders instead of blurred photos: ${err?.message || err}`);
    return null;
  }
}

export async function blurPhoto(photo: string | undefined | null): Promise<string> {
  if (!photo || typeof photo !== 'string') return '';
  const match = DATA_URL.exec(photo);
  if (!match) return '';

  const key = crypto.createHash('sha1').update(photo).digest('hex');
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const sharp = loadSharp();
  if (!sharp) return '';

  try {
    const input = Buffer.from(match[1], 'base64');
    const out: Buffer = await sharp(input, { failOn: 'none' })
      .rotate() // respect the phone's orientation before shrinking
      .resize(BLUR_WIDTH, BLUR_HEIGHT, { fit: 'cover' })
      .blur(BLUR_SIGMA)
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();
    const result = `data:image/jpeg;base64,${out.toString('base64')}`;

    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string); // oldest first
    cache.set(key, result);
    return result;
  } catch (err: any) {
    logger.warn(`Could not blur a photo: ${err?.message || err}`);
    return '';
  }
}
