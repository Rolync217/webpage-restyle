#!/usr/bin/env node
// Measure every animation on a page as exact numbers, so it can be rebuilt with the
// same feel: how long it runs, its speed curve, its delay, what it changes (keyframes),
// and how far down the page the visitor had scrolled when it started.
// Reads the running page only. It never downloads or copies the site's code, images or fonts.
//
// Usage:
//   node measure-motion.mjs <url> [--out=motion.json] [--headless] [--width=1440] [--height=900]
//
// Covers: CSS animations, CSS transitions, Web Animations, and GSAP tweens when GSAP is present.
// Output: { animations: [...], hovers: [...], gsap: [...], summary: {...} }

import { writeFileSync } from 'fs';
import { openPage, gotoSettled, toUrl, wantHeadless, flag } from './lib/browser.mjs';

const [, , target, ...flags] = process.argv;
if (!target || target.startsWith('--')) {
  console.error('Usage: node measure-motion.mjs <url> [--out=motion.json] [--headless]');
  process.exit(2);
}
const out = flag(flags, 'out', '');
const width = Number(flag(flags, 'width', '1440'));
const height = Number(flag(flags, 'height', '900'));

const { page, done } = await openPage({ headless: wantHeadless(flags), width, height });
try {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoSettled(page, toUrl(target));

  // Collect running animations at the current scroll position.
  const SNAP = () => {
    const label = (el) => {
      if (!el || el.nodeType !== 1) return '';
      const text = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      return `<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls : ''}> ${text.slice(0, 60)}`;
    };
    const round = (n) => (typeof n === 'number' ? Math.round(n * 1000) / 1000 : n);
    return document.getAnimations().map((a) => {
      const e = a.effect;
      const t = e && e.getTiming ? e.getTiming() : {};
      let frames = [];
      try { frames = e.getKeyframes().map((k) => { const o = {}; for (const [kk, v] of Object.entries(k)) if (!['composite', 'computedOffset'].includes(kk)) o[kk] = round(v); return o; }); } catch {}
      const kind = a.constructor.name === 'CSSAnimation' ? 'css-animation' : a.constructor.name === 'CSSTransition' ? 'css-transition' : 'web-animation';
      return {
        kind,
        name: a.animationName || a.transitionProperty || a.id || '',
        element: label(e && e.target),
        // A CSS animation's own speed curve sits on its keyframes; the overall timing says 'linear'.
        duration: t.duration, delay: t.delay, easing: t.easing && t.easing !== 'linear' ? t.easing : ((frames[0] && frames[0].easing) || t.easing), iterations: t.iterations === Infinity ? 'infinite' : t.iterations,
        direction: t.direction, fill: t.fill,
        keyframes: frames,
      };
    });
  };

  const seen = new Map();
  const add = (list, scrollPct) => {
    for (const a of list) {
      const key = JSON.stringify([a.kind, a.name, a.element, a.duration, a.easing, a.keyframes]);
      if (!seen.has(key)) seen.set(key, { ...a, startsAtScroll: `${scrollPct}%` });
    }
  };

  const total = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  add(await page.evaluate(SNAP), 0);
  const step = Math.max(150, Math.floor(height / 3));
  for (let y = step; y <= total + step; y += step) {
    const top = Math.min(y, total);
    await page.evaluate((t) => window.scrollTo({ top: t, behavior: 'instant' }), top);
    // Sample a few times: scroll-triggered animations start a moment after the scroll.
    for (const w of [60, 250, 600]) {
      await page.waitForTimeout(w);
      add(await page.evaluate(SNAP), total > 0 ? Math.round((top / total) * 100) : 0);
    }
    if (top === total) break;
  }

  // Hover feel: what changes, how fast, on links and buttons (transition settings).
  const hovers = await page.evaluate(() => {
    const out = new Map();
    for (const el of document.querySelectorAll('a,button,[role="button"]')) {
      const s = getComputedStyle(el);
      if (!s.transitionDuration || s.transitionDuration.split(',').every((d) => parseFloat(d) === 0)) continue;
      const key = [s.transitionProperty, s.transitionDuration, s.transitionTimingFunction, s.transitionDelay].join(' | ');
      if (!out.has(key)) out.set(key, { property: s.transitionProperty, duration: s.transitionDuration, easing: s.transitionTimingFunction, delay: s.transitionDelay, example: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40), count: 0 });
      out.get(key).count++;
    }
    return [...out.values()].sort((a, b) => b.count - a.count).slice(0, 15);
  });

  // GSAP keeps its tweens in a timeline, not in document.getAnimations().
  const gsap = await page.evaluate(() => {
    const g = window.gsap;
    if (!g || !g.globalTimeline) return [];
    const pick = (v) => { const o = {}; for (const [k, x] of Object.entries(v || {})) if (['number', 'string', 'boolean'].includes(typeof x)) o[k] = x; return o; };
    return g.globalTimeline.getChildren(true, true, false).slice(0, 60).map((t) => ({
      duration: t.duration(), delay: t.delay(), ease: t.vars && typeof t.vars.ease === 'string' ? t.vars.ease : undefined,
      vars: pick(t.vars), scrollTrigger: !!(t.vars && t.vars.scrollTrigger),
    }));
  }).catch(() => []);

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

  const animations = [...seen.values()].sort((a, b) => parseInt(a.startsAtScroll) - parseInt(b.startsAtScroll));
  const count = (k) => animations.filter((a) => a.kind === k).length;
  const result = {
    animations, hovers, gsap,
    summary: {
      cssAnimations: count('css-animation'), cssTransitions: count('css-transition'), webAnimations: count('web-animation'),
      gsapTweens: gsap.length, hoverStyles: hovers.length,
      note: 'Rebuild each effect with these numbers in your own code. Do not copy the site\'s files, images or fonts.',
    },
  };
  const json = JSON.stringify(result, null, 2) + '\n';
  if (out) {
    writeFileSync(out, json);
    const s = result.summary;
    console.error(`Saved ${out}: ${s.cssAnimations} CSS animations, ${s.cssTransitions} transitions, ${s.webAnimations} web animations, ${s.gsapTweens} GSAP tweens, ${s.hoverStyles} hover styles`);
  } else process.stdout.write(json);
} finally {
  await done();
}
