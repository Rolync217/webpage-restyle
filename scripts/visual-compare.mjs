#!/usr/bin/env node
// Side-by-side "Reference | Yours (before) | Yours (after)" like the clone-a-site reels,
// for desktop and mobile.
//
// Usage:
//   node visual-compare.mjs --ref=<url|file|png> --before=<url|file|png> --after=<url|file|png> --out=<dir>
//        [--headless] [--full] [--max-height=3200]
//
// Each pane can be a live URL / local file (screenshotted now) or a PNG shot earlier.
// For a PNG, give two with a {view} placeholder, e.g. --before=shots/before-{view}.png
// (view = desktop | mobile). Shoot "before" BEFORE you edit anything: once the code
// changes there is no "before" page left to screenshot.
//
// Output: <out>/<pane>-<view>.png for every live pane, and
//         <out>/compare-desktop.png, <out>/compare-mobile.png

import { mkdirSync, readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { openPage, gotoSettled, toUrl, wantHeadless, flag } from './lib/browser.mjs';

const flags = process.argv.slice(2);
const panes = [
  { name: 'reference', label: 'Reference', src: flag(flags, 'ref', '') },
  { name: 'before', label: 'Yours (before)', src: flag(flags, 'before', '') },
  { name: 'after', label: 'Yours (after)', src: flag(flags, 'after', '') },
].filter((p) => p.src);
const out = resolve(flag(flags, 'out', ''));
if (!flag(flags, 'out', '') || panes.length < 2) {
  console.error('Usage: node visual-compare.mjs --ref=<url|png> --before=<url|png> --after=<url|png> --out=<dir> [--headless] [--full]');
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const headless = wantHeadless(flags);
const full = flags.includes('--full');
const maxH = Number(flag(flags, 'max-height', '3200'));

const VIEWS = {
  desktop: { width: 1440, height: 900, mobile: false },
  mobile: { width: 390, height: 844, mobile: true },
};

const isPng = (s) => /\.png$/i.test(s);

async function shoot(src, view, file) {
  const v = VIEWS[view];
  const { page, done } = await openPage({ headless, ...v });
  try {
    await gotoSettled(page, toUrl(src));
    if (full) {
      const h = Math.min(maxH, await page.evaluate(() => document.documentElement.scrollHeight));
      await page.screenshot({ path: file, clip: { x: 0, y: 0, width: v.width, height: h }, fullPage: true });
    } else {
      await page.screenshot({ path: file });
    }
  } finally { await done(); }
}

const written = [];
for (const view of Object.keys(VIEWS)) {
  const files = [];
  for (const p of panes) {
    let file;
    if (isPng(p.src)) {
      file = resolve(p.src.replace('{view}', view));
      if (!existsSync(file)) { console.error(`Missing screenshot: ${file}`); process.exit(2); }
    } else {
      file = resolve(out, `${p.name}-${view}.png`);
      await shoot(p.src, view, file);
    }
    files.push({ ...p, file });
  }

  // Compose with the browser itself: no image library needed.
  const colW = view === 'desktop' ? 720 : 390;
  const cells = files.map((f) => `
    <figure>
      <figcaption>${f.label}</figcaption>
      <img src="data:image/png;base64,${readFileSync(f.file).toString('base64')}">
    </figure>`).join('');
  const html = `<!doctype html><html><head><style>
    * { box-sizing: border-box; margin: 0; }
    body { background: #111; padding: 24px; display: inline-flex; gap: 24px; align-items: flex-start; font-family: -apple-system, Helvetica, Arial, sans-serif; }
    figure { width: ${colW}px; }
    figcaption { color: #fff; font-size: 26px; font-weight: 700; text-align: center; padding: 10px 0 16px; letter-spacing: .02em; }
    figure:last-child figcaption { color: #7CFFB2; }
    img { width: 100%; display: block; border-radius: 10px; box-shadow: 0 0 0 1px #333; }
  </style></head><body>${cells}</body></html>`;
  const { page, done } = await openPage({ headless: true, width: 400, height: 400 });
  try {
    await page.setContent(html, { waitUntil: 'load' });
    const target = resolve(out, `compare-${view}.png`);
    await page.locator('body').screenshot({ path: target });
    written.push(target);
  } finally { await done(); }
}
for (const w of written) console.log(`Saved: ${w}`);
