#!/usr/bin/env node
// Open what sits behind clicks — tabs, accordions, dropdown menus, pop-ups — take a picture
// of each, record its look, then put the page back the way it was.
//
// Usage:
//   node click-capture.mjs <url> <output-folder> [--max=20] [--headless] [--width=1440] [--height=900]
//
// Output: <output-folder>/click-NN.png and <output-folder>/clicks.json
//
// Never clicks anything that could buy, pay, submit, sign up, log in/out, delete, or leave the
// page: links that go somewhere, form submit buttons, and any control whose words match the
// list below are skipped and listed under "skipped".

import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { openPage, gotoSettled, toUrl, wantHeadless, flag } from './lib/browser.mjs';

const [, , target, outDir, ...flags] = process.argv;
if (!target || !outDir || target.startsWith('--')) {
  console.error('Usage: node click-capture.mjs <url> <output-folder> [--max=20] [--headless]');
  process.exit(2);
}
const max = Number(flag(flags, 'max', '20'));
const width = Number(flag(flags, 'width', '1440'));
const height = Number(flag(flags, 'height', '900'));
mkdirSync(outDir, { recursive: true });

const DANGER = /\b(buy|purchase|checkout|check out|add to (bag|cart|basket)|pay|order|subscribe|sign ?up|register|log ?in|log ?out|sign ?in|sign ?out|delete|remove|cancel (plan|subscription)|submit|send|book|download|install|accept|agree)\b/i;

const { page, done } = await openPage({ headless: wantHeadless(flags), width, height });
const url = toUrl(target);
try {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoSettled(page, url);

  // Find candidates and tag each with a stable data attribute so we can find it again.
  const found = await page.evaluate(({ dangerSrc, max }) => {
    const danger = new RegExp(dangerSrc, 'i');
    const words = (el) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
    const sel = [
      '[role="tab"]', 'details > summary', '[aria-expanded]', '[aria-haspopup]', 'button[aria-controls]',
      '[data-toggle]', '[data-bs-toggle]',
    ].join(',');
    const seen = new Set(); const pick = []; const skipped = [];
    for (const el of document.querySelectorAll(sel)) {
      if (seen.has(el)) continue; seen.add(el);
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || !el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) continue;
      const w = words(el).slice(0, 60);
      const kind = el.getAttribute('role') === 'tab' ? 'tab' : el.tagName === 'SUMMARY' ? 'accordion'
        : el.hasAttribute('aria-haspopup') ? 'menu' : 'toggle';
      const leaves = el.tagName === 'A' && el.getAttribute('href') && !/^#/.test(el.getAttribute('href'));
      // A <button> is type "submit" by default even outside a form; only one inside a form sends anything.
      const submits = !!el.form && (el.type === 'submit' || el.type === 'image');
      if (danger.test(w) || leaves || submits) { skipped.push({ kind, words: w, why: leaves ? 'goes to another page' : submits ? 'submits a form' : 'could buy, sign up, delete or send' }); continue; }
      if (pick.length >= max) continue;
      el.setAttribute('data-wsa-click', String(pick.length));
      pick.push({ n: pick.length, kind, words: w, expanded: el.getAttribute('aria-expanded'), selected: el.getAttribute('aria-selected') });
    }
    return { pick, skipped };
  }, { dangerSrc: DANGER.source, max });

  const results = [];
  for (const c of found.pick) {
    const loc = page.locator(`[data-wsa-click="${c.n}"]`);
    const before = page.url();
    const visibleBefore = await page.evaluate(() => document.querySelectorAll('body *').length - [...document.querySelectorAll('body *')].filter((e) => !e.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })).length);
    // Three ways to open it, in order. Many menus (apple.com's) open on HOVER for a mouse and
    // keep a keyboard-only button underneath that a mouse cannot press.
    const isOpen = () => page.evaluate((n) => {
      const el = document.querySelector(`[data-wsa-click="${n}"]`);
      if (!el) return false;
      if (el.getAttribute('aria-expanded') === 'true' || el.getAttribute('aria-selected') === 'true') return true;
      const d = el.closest('details'); if (d && d.open) return true;
      const id = el.getAttribute('aria-controls'); const panel = id && document.getElementById(id);
      return !!(panel && panel.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }));
    }, c.n);
    let how = '';
    try { await loc.scrollIntoViewIfNeeded({ timeout: 3000 }); } catch {}
    try { await loc.click({ timeout: 1500, noWaitAfter: true }); how = 'click'; } catch {}
    if (how) await page.waitForTimeout(500);
    if (!how || (c.kind !== 'tab' && !(await isOpen()))) {
      const box = await loc.boundingBox().catch(() => null);
      if (box) { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(700); if (await isOpen()) how = 'hover'; }
    }
    if (!how || (c.kind !== 'tab' && !(await isOpen()))) {
      try { await loc.focus({ timeout: 1500 }); await page.keyboard.press('Enter'); await page.waitForTimeout(500); if (await isOpen()) how = 'keyboard'; } catch {}
    }
    if (!how) {
      results.push({ ...c, ok: false, error: 'would not open by click, hover or keyboard' });
      continue;
    }
    await page.waitForTimeout(600);
    if (page.url() !== before) { // it navigated after all: note it and come back
      results.push({ ...c, ok: false, error: `navigated to ${page.url()}; went back` });
      await gotoSettled(page, url);
      continue;
    }
    const shot = join(outDir, `click-${String(c.n).padStart(2, '0')}.png`);
    await page.screenshot({ path: shot });
    const opened = await page.evaluate((n) => {
      const el = document.querySelector(`[data-wsa-click="${n}"]`);
      const id = el && el.getAttribute('aria-controls');
      const panel = (id && document.getElementById(id)) || (el && el.closest('details')) || null;
      if (!panel) return null;
      const s = getComputedStyle(panel); const r = panel.getBoundingClientRect();
      return { background: s.backgroundColor, color: s.color, font: s.fontFamily.split(',')[0], radius: s.borderRadius,
        shadow: s.boxShadow, padding: s.padding, width: Math.round(r.width), height: Math.round(r.height),
        transition: `${s.transitionProperty} ${s.transitionDuration} ${s.transitionTimingFunction}` };
    }, c.n);
    const visibleAfter = await page.evaluate(() => document.querySelectorAll('body *').length - [...document.querySelectorAll('body *')].filter((e) => !e.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })).length);
    results.push({ ...c, ok: true, how, shot, newlyVisibleElements: visibleAfter - visibleBefore, panel: opened });

    // Put it back: Escape closes menus and pop-ups; a second click closes accordions and toggles.
    await page.keyboard.press('Escape').catch(() => {});
    await page.mouse.move(5, height - 5).catch(() => {}); // hover menus close when the mouse leaves
    if (c.kind !== 'tab') {
      const still = await page.evaluate((n) => { const el = document.querySelector(`[data-wsa-click="${n}"]`); return el && (el.getAttribute('aria-expanded') === 'true' || (el.closest('details') && el.closest('details').open)); }, c.n);
      if (still) await loc.click({ timeout: 2000, noWaitAfter: true }).catch(() => {});
    }
    await page.waitForTimeout(400);
  }

  const summary = { clicked: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, skipped: found.skipped.length };
  writeFileSync(join(outDir, 'clicks.json'), JSON.stringify({ summary, results, skipped: found.skipped }, null, 2) + '\n');
  console.error(`Saved ${join(outDir, 'clicks.json')}: opened ${summary.clicked}, failed ${summary.failed}, skipped ${summary.skipped} (unsafe or leaves the page)`);
} finally {
  await done();
}
