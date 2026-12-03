// Shared browser plumbing for webpage-restyle.
//
// Two modes:
//   - CDP (default when the QA Chrome answers on :9222): attaches to the visible
//     QA Chrome the user can watch. Opens ONE new tab per call and closes only that tab.
//   - Headless (--headless, or WSA_HEADLESS=1, or no QA Chrome running): launches the
//     system Google Chrome headless. Used by the tests and for local files, so the
//     user's QA Chrome is never touched.
//
// Playwright is resolved from the npx cache ($PW, else the newest ~/.npm/_npx/*/node_modules/playwright).

import { createRequire } from 'module';
import { execSync } from 'child_process';
import { existsSync, statSync } from 'fs';
import { resolve } from 'path';
import { pathToFileURL } from 'url';

const require = createRequire(import.meta.url);

export function resolvePlaywright() {
  let pw = process.env.PW;
  if (!pw || !existsSync(pw)) {
    try {
      pw = execSync('ls -td "$HOME"/.npm/_npx/*/node_modules/playwright 2>/dev/null | head -1', { shell: '/bin/bash' })
        .toString().trim();
    } catch { pw = ''; }
  }
  if (!pw || !existsSync(pw)) {
    throw new Error('Playwright not found in the npx cache. Run scripts/setup.sh (or `npx playwright --version`) first.');
  }
  return require(pw);
}

// A Chrome with every window closed cannot be attached to ("Browser context management is
// not supported"). Open a blank tab first if it has none.
async function ensureTab(port = 9222) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    if (!list.some((t) => t.type === 'page')) await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
  } catch {}
}

async function cdpUp(port = 9222) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch { return false; }
}

// Accept a URL, a path to an .html file, or a folder containing index.html.
export function toUrl(target) {
  if (/^(https?|file|about|data):/i.test(target)) return target;
  let p = resolve(target);
  if (existsSync(p) && statSync(p).isDirectory()) p = resolve(p, 'index.html');
  if (!existsSync(p)) throw new Error(`Not a URL and no such file: ${target}`);
  return pathToFileURL(p).href;
}

export function wantHeadless(flags = []) {
  return flags.includes('--headless') || process.env.WSA_HEADLESS === '1';
}

// Returns { page, done } where done() closes the tab (CDP) or the browser (headless).
export async function openPage({ headless = false, width = 1440, height = 900, mobile = false } = {}) {
  const { chromium } = resolvePlaywright();
  const useCdp = !headless && await cdpUp();
  if (useCdp) {
    await ensureTab();
    const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
    const ctx = browser.contexts()[0];
    const page = await ctx.newPage();
    await page.setViewportSize({ width, height });
    return { page, mode: 'cdp', done: async () => { await page.close().catch(() => {}); await browser.close(); } };
  }
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  } catch {
    browser = await chromium.launch({ headless: true }); // bundled Chromium, if installed
  }
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: 'reduce', // stable shots and stable text for the extractor
  });
  const page = await ctx.newPage();
  return { page, mode: 'headless', done: async () => { await browser.close(); } };
}

export async function gotoSettled(page, url) {
  await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(async (e) => {
    // Some sites never go network-idle (analytics beacons). Fall back to load.
    if (!/Timeout/i.test(String(e))) throw e;
  });
  await page.waitForLoadState('load').catch(() => {});
  await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
  await page.waitForTimeout(800);
}

export function flag(flags, name, dflt) {
  const f = flags.find((x) => x.startsWith(`--${name}=`));
  return f ? f.slice(name.length + 3) : dflt;
}

// Scroll to the bottom a screen at a time and back, so anything that only appears
// on scroll (fade-ins, lazy images) has appeared before the page is read.
export async function scrollThrough(page) {
  await page.evaluate(async () => {
    const step = Math.max(200, Math.floor(window.innerHeight * 0.8));
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    // behavior 'instant': a page with `scroll-behavior: smooth` would otherwise glide, and the
    // next jump would cut the glide off before the bottom of the page was ever on screen.
    const go = (top) => window.scrollTo({ top, behavior: 'instant' });
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      go(y);
      await pause(150);
    }
    go(document.documentElement.scrollHeight);
    await pause(600);
    go(0);
  }).catch(() => {});
  await page.waitForTimeout(1500); // let entrance transitions finish
}

// Motion ON: walk down the page half a screen at a time. At each stop, look twice, 3 s apart,
// at everything in the middle of the screen. Something that is see-through (opacity 0) at
// EVERY look while it sat mid-screen never appeared: a fade-in that never finishes.
// A looping demo hides lines for a moment, so it is see-through at some looks, never all;
// anything still see-through after the walk is then watched on screen for up to 15 s.
export async function findStuckSeeThrough(page, { gap = 3000, watch = 15000 } = {}) {
  const LOOK = (band) => {
    const out = [];
    const H = window.innerHeight;
    const lo = H * (0.5 - band / 2), hi = H * (0.5 + band / 2);
    const els = document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,a,button,img,label,summary,blockquote,figcaption,input,select,textarea');
    // Tag each element the first time it is seen. A position in the page's list is not
    // stable: a demo that adds and removes lines shifts every index after it.
    window.__wsaK = window.__wsaK || 0;
    els.forEach((el) => {
      if (el.closest('[hidden],[aria-hidden="true"],script,style,template')) return;
      if (!el.checkVisibility({ checkVisibilityCSS: true })) return;      // hidden on purpose, not by fading
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const mid = r.top + r.height / 2;
      if (mid < lo || mid > hi) return;
      const text = (el.tagName === 'IMG' ? el.getAttribute('alt') : el.textContent || el.getAttribute('aria-label') || '')
        .replace(/\s+/g, ' ').trim();
      if (!text) return;
      if (!el.dataset.wsaK) el.dataset.wsaK = String(++window.__wsaK);
      const i = el.dataset.wsaK;
      out.push({ i, tag: el.tagName.toLowerCase(), text: text.slice(0, 120), y: Math.round(r.top + scrollY),
        see: el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true, opacityProperty: true }) });
    });
    return out;
  };
  const seen = new Map(); // element index -> { item, looks, visibleOnce }
  const H = await page.evaluate(() => window.innerHeight);
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y <= total; y += Math.floor(H / 2)) {
    await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
    for (const wait of [1200, gap]) {
      await page.waitForTimeout(wait);
      for (const it of await page.evaluate(LOOK, 0.6)) {
        const s = seen.get(it.i) || { item: it, looks: 0, visibleOnce: false };
        s.looks++; if (it.see) s.visibleOnce = true;
        seen.set(it.i, s);
      }
    }
  }
  // Last chance for each suspect: hold it in the middle of the screen and watch it for up
  // to `watch` ms. A demo line that only shows late in its loop will show; a fade-in that is
  // stuck stays see-through the whole time.
  const suspects = [...seen.values()].filter((s) => s.looks >= 2 && !s.visibleOnce);
  const stuckList = [];
  for (const s of suspects) {
    const shows = await page.evaluate(async ({ i, tag, text, watch }) => {
      const words = (e) => (e.tagName === 'IMG' ? e.getAttribute('alt') : e.textContent || e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const see = (e) => e.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true, opacityProperty: true });
      // The same element if it is still there; otherwise any element with the same words
      // (a demo may have re-drawn the line as a new element).
      const find = () => document.querySelector(`[data-wsa-k="${i}"]`) ||
        [...document.querySelectorAll(tag)].find((e) => words(e) === text);
      const first = find();
      if (!first) return true;
      first.scrollIntoView({ block: 'center', behavior: 'instant' });
      const until = Date.now() + watch;
      while (Date.now() < until) {
        const now = find();
        if (!now) return true;
        if (see(now) || [...document.querySelectorAll(tag)].some((e) => words(e) === text && see(e))) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    }, { i: s.item.i, tag: s.item.tag, text: s.item.text, watch });
    if (!shows) stuckList.push(s);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const stuck = stuckList.map(({ item }) => ({ tag: item.tag, text: item.text, y: item.y }));
  // the same words found twice (a heading and its link) -> once
  const keyed = new Map(stuck.map((s) => [`${s.tag}|${s.text}`, s]));
  return [...keyed.values()].sort((a, b) => a.y - b.y || a.text.localeCompare(b.text)).map(({ tag, text }) => ({ tag, text }));
}
