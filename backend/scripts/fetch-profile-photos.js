#!/usr/bin/env node
/**
 * Fetches AI-generated portrait images from Pollinations (keyless endpoint) for the prompts produced by
 * `seed-profiles.js --prompts <file>`. Third-party service: verify its current terms before public/commercial use.
 *
 * Usage (from /backend):
 *   node scripts/fetch-profile-photos.js --prompts prompts.json --out <empty-dir> [--only girl-001.jpg,boy-001.jpg]
 *                                        [--size 512] [--delay 4000] [--model flux]
 *
 * - Skips files that already exist (safe to re-run / resume).
 * - Only prompt text is sent to the service (generic portrait descriptions, nothing about this project).
 * - Every download is checked to be a real JPEG/PNG before it is saved; other responses are rejected.
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : d; };
const promptsFile = val('--prompts');
const outDir = val('--out');
if (!promptsFile || !outDir) { console.error('Usage: --prompts <file> --out <dir> [--only a.jpg,b.jpg] [--size 512] [--delay 4000] [--model flux]'); process.exit(1); }
const size = parseInt(val('--size', '512'), 10);
const delay = parseInt(val('--delay', '4000'), 10);
const model = val('--model', 'flux');
const only = val('--only') ? new Set(val('--only').split(',')) : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kind = (b) => (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF ? 'jpg' : b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) ? 'png' : null);

async function fetchOne(item, seed) {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(item.prompt)}?width=${size}&height=${size}&seed=${seed}&model=${model}&nologo=true`;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 120000);
      const res = await fetch(url, { signal: ac.signal });
      clearTimeout(t);
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const k = kind(buf);
        if (!k) throw new Error(`not an image (content-type ${res.headers.get('content-type')}, ${buf.length} bytes)`);
        return { buf, ext: k };
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      const wait = 5000 * attempt;
      console.warn(`  ${item.file} attempt ${attempt} failed: ${e.message}${attempt < 5 ? ` - retrying in ${wait / 1000}s` : ''}`);
      if (attempt < 5) await sleep(wait);
    }
  }
  return null;
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const items = JSON.parse(fs.readFileSync(promptsFile, 'utf8')).filter((i) => !only || only.has(i.file));
  let ok = 0, skipped = 0; const failed = []; let totalBytes = 0;
  for (let n = 0; n < items.length; n++) {
    const item = items[n];
    const dest = path.join(outDir, item.file);
    if (fs.existsSync(dest)) { skipped++; continue; }
    const seed = 1000 + parseInt(item.file.replace(/\D/g, ''), 10) + (item.gender === 'boy' ? 500 : 0);
    const r = await fetchOne(item, seed);
    if (!r) { failed.push(item.file); continue; }
    if (r.ext !== 'jpg') console.warn(`  note: ${item.file} came back as ${r.ext}, saved with .jpg name`);
    fs.writeFileSync(dest, r.buf);
    ok++; totalBytes += r.buf.length;
    console.log(`[${n + 1}/${items.length}] ${item.file} saved (${(r.buf.length / 1024).toFixed(0)} KB)`);
    if (n < items.length - 1) await sleep(delay);
  }
  console.log(`\nDone: ${ok} saved (${(totalBytes / 1048576).toFixed(1)} MB), ${skipped} already existed, ${failed.length} failed.`);
  if (failed.length) console.log('Failed: ' + failed.join(', '));
  process.exit(failed.length ? 2 : 0);
})();
