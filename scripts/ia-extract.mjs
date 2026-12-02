#!/usr/bin/env node
// Extract the information architecture (IA) of a page into JSON.
//
// Usage:
//   node ia-extract.mjs <url | file.html | folder-with-index.html> [--out=ia.json]
//        [--headless] [--self-hosts=mysite.com,localhost:3000] [--width=1440]
//
// --self-hosts  hosts that count as "this site", so https://mysite.com/pricing on the
//               live page and http://localhost:3000/pricing on the rebuild both become /pricing.
// No timestamps in the output: the same page always gives byte-identical JSON.
//
// The content list is read with "reduce motion" switched on, so demos that respect it
// (most do) show their finished, still version instead of a frame caught mid-play.
// The page is scrolled through first (so scroll fade-ins have played), then read TWICE a
// few seconds apart. Anything that differs between the two reads is still moving (a typing
// demo, a carousel, a live counter): it is left out of the list and named under `unstable`,
// because a sentence caught half-typed is not content anyone can promise to keep.
// --gap=<ms> sets the wait between the reads (default 3000; 0 = read once).
//
// Then a second visit with motion ON looks for anything that never appears while it sits
// on screen (a fade-in that never finishes) and lists it under `neverAppears`.
// --no-motion-pass skips that visit.

import { writeFileSync } from 'fs';
import { openPage, gotoSettled, scrollThrough, findStuckSeeThrough, toUrl, wantHeadless, flag } from './lib/browser.mjs';
import { extractIA } from './lib/ia-dom.mjs';

const [, , target, ...flags] = process.argv;
if (!target || target.startsWith('--')) {
  console.error('Usage: node ia-extract.mjs <url|file|folder> [--out=ia.json] [--headless] [--self-hosts=a.com,b:3000]');
  process.exit(2);
}

const selfHosts = (flag(flags, 'self-hosts', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const width = Number(flag(flags, 'width', '1440'));
const out = flag(flags, 'out', '');

const url = toUrl(target);
const { page, done } = await openPage({ headless: wantHeadless(flags), width, height: 900 });
try {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoSettled(page, url);
  await scrollThrough(page);
  const gap = Number(flag(flags, 'gap', '3000'));
  const first = await page.evaluate(extractIA, { selfHosts });
  let ia = first;
  const unstable = [];
  if (gap > 0) {
    await page.waitForTimeout(gap);
    const second = await page.evaluate(extractIA, { selfHosts });
    ia = {};
    for (const k of Object.keys(first)) {
      if (!Array.isArray(first[k])) { ia[k] = first[k]; continue; }
      const again = new Set((second[k] || []).map((x) => JSON.stringify(x)));
      ia[k] = first[k].filter((x) => {
        if (again.has(JSON.stringify(x))) return true;
        unstable.push({ kind: k, item: x });
        return false;
      });
    }
  }
  if (unstable.length) ia.unstable = unstable;
  if (!flags.includes('--no-motion-pass')) {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await gotoSettled(page, url);
    ia.neverAppears = await findStuckSeeThrough(page, { gap: gap > 0 ? gap : 3000 });
  }
  const json = JSON.stringify({ schema: 'webpage-restyle/ia@1', ...ia }, null, 2) + '\n';
  if (out) {
    writeFileSync(out, json);
    const c = (k) => (Array.isArray(ia[k]) ? ia[k].length : 0);
    console.error(`Saved ${out}: ${c('sections')} sections, ${c('headings')} headings, ${c('nav')} nav, ` +
      `${c('ctas')} CTAs, ${c('links')} links, ${c('forms')} forms, ${c('images')} images, ${c('text')} text blocks, ${c('meta')} meta` +
      (unstable.length ? `; ${unstable.length} still-moving item(s) left out (see "unstable")` : '') +
      (ia.neverAppears && ia.neverAppears.length ? `; ${ia.neverAppears.length} item(s) never appear on screen (see "neverAppears")` : ''));
  } else {
    process.stdout.write(json);
  }
} finally {
  await done();
}
