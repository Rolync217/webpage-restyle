// Tests for the deterministic scripts. Run: node --test tests/   (from the skill folder)
// Browser tests use headless system Chrome; they never touch the QA Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffIA, renderReport, jaccard } from '../scripts/lib/ia-diff-core.mjs';
import { parseColor, checkTokens } from '../scripts/lib/tokens-core.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const S = (f) => resolve(here, '../scripts', f);
const F = (f) => resolve(here, 'fixtures', f);
const tmp = mkdtempSync(join(tmpdir(), 'wsa-test-'));
const node = (script, args) => spawnSync(process.execPath, [S(script), ...args], { encoding: 'utf8', env: { ...process.env, WSA_HEADLESS: '1' } });

const extract = (name) => {
  const out = join(tmp, `${name}.json`);
  const r = node('ia-extract.mjs', [F(`${name}.html`), `--out=${out}`, '--headless']);
  assert.equal(r.status, 0, r.stderr);
  return out;
};

let ORIG, REB, FIXED;
test('extract IA from the three fixtures', () => {
  ORIG = extract('original'); REB = extract('rebuilt'); FIXED = extract('rebuilt-fixed');
  const ia = JSON.parse(readFileSync(ORIG, 'utf8'));
  assert.deepEqual(ia.nav.map((n) => n.text), ['Home', 'Features', 'Pricing', 'Blog', 'Contact']);
  assert.deepEqual(ia.nav.map((n) => n.href), ['/', '#features', '/pricing', '/blog', '/contact']);
  assert.deepEqual(ia.ctas.map((c) => c.text), ['Start free trial', 'Book a demo', 'Join the waitlist']);
  assert.deepEqual(ia.headings.map((h) => `h${h.level} ${h.text}`), [
    'h1 Notes that write themselves', 'h2 Why teams switch', 'h3 Searchable', 'h3 Private',
    'h2 Simple, honest pricing', 'h2 Get early access']);
  assert.equal(ia.headings[2].parent, 'Why teams switch'); // heading tree
  assert.deepEqual(ia.sections.map((s) => s.key), ['(header)', '#hero', '#features', '#pricing', '#signup', '(footer)']);
  assert.deepEqual(ia.forms[0].fields.map((f) => [f.name, f.type, f.label, f.required]),
    [['email', 'email', 'Work email', true], ['team', 'select', 'Team size', false]]);
  assert.deepEqual(ia.images.map((i) => [i.src, i.alt]), [['logo.png', 'Acme Notes logo'], ['hero.png', 'A meeting summary on a laptop']]);
  assert.ok(ia.meta.find((m) => m.key === 'description'));
  // whitespace normalised: the original has three spaces inside this sentence
  assert.ok(ia.text.some((t) => t.text === 'Acme listens to your meetings and hands you clean notes in seconds.'));
});

test('extraction is deterministic (same page twice -> byte-identical JSON)', () => {
  const again = join(tmp, 'original-again.json');
  const r = node('ia-extract.mjs', [F('original.html'), `--out=${again}`, '--headless']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(again, 'utf8'), readFileSync(ORIG, 'utf8'));
});

test('restyle-only changes (classes, wrappers, uppercase CSS, whitespace) are not reported', () => {
  const d = diffIA(JSON.parse(readFileSync(ORIG, 'utf8')), JSON.parse(readFileSync(FIXED, 'utf8')));
  assert.equal(d.pass, true, renderReport(d));
  assert.equal(d.mustFix.length, 0);
});

test('diff finds exactly the removed CTA, the changed heading and the dropped nav link', () => {
  const d = diffIA(JSON.parse(readFileSync(ORIG, 'utf8')), JSON.parse(readFileSync(REB, 'utf8')));
  assert.equal(d.pass, false);
  assert.deepEqual(d.mustFix.map((m) => [m.status, m.id]), [
    ['missing', 'nav:Blog -> /blog'],
    ['changed', 'heading:h2 Simple, honest pricing'],
    ['missing', 'cta:Book a demo -> /demo'],
  ]);
  const h = d.mustFix[1];
  assert.equal(h.now.data.text, 'Plans for every team');
  assert.match(d.mustFix[2].where, /section "#hero", after a "Start free trial"/);
  // the new testimonials section is listed as added, and does not fail the run
  assert.ok(d.items.some((x) => x.status === 'added' && x.id === 'section:#quotes'));
});

test('ia-diff CLI: exit 1 + machine-readable block on failure, same output every run', () => {
  const a = node('ia-diff.mjs', [ORIG, REB]);
  const b = node('ia-diff.mjs', [ORIG, REB]);
  assert.equal(a.status, 1);
  assert.equal(a.stdout, b.stdout);
  const block = a.stdout.split('=== IA-DIFF INSTRUCTIONS (machine-readable) ===')[1].split('=== END IA-DIFF INSTRUCTIONS ===')[0];
  const inst = JSON.parse(block);
  assert.equal(inst.status, 'fail');
  assert.equal(inst.mustFixCount, 3);
  assert.deepEqual(inst.mustFix.map((m) => m.action), ['restore', 'revert to original (or get the user to approve the change)', 'restore']);
  assert.equal(inst.mustFix[0].approveWith.id, 'nav:Blog -> /blog');
});

test('ia-diff CLI: exit 0 when the losses are restored', () => {
  const r = node('ia-diff.mjs', [ORIG, FIXED]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /RESULT: PASS/);
});

test('approvals: approved changes pass, unapproved ones still fail', () => {
  const all = node('ia-diff.mjs', [ORIG, REB, `--approved=${F('approvals-all.json')}`]);
  assert.equal(all.status, 0, all.stdout);
  assert.match(all.stdout, /3 approved change/);
  const one = join(tmp, 'approve-heading-only.json');
  writeFileSync(one, JSON.stringify({ approved: [{ id: 'heading:h2 Simple, honest pricing', allow: 'changed' }] }));
  const part = node('ia-diff.mjs', [ORIG, REB, `--approved=${one}`]);
  assert.equal(part.status, 1);
  assert.match(part.stdout, /2 item\(s\) from the original page/);
  // approving the wrong kind of change does not count
  const wrong = join(tmp, 'approve-wrong.json');
  writeFileSync(wrong, JSON.stringify({ approved: [{ id: 'cta:Book a demo -> /demo', allow: 'changed' }] }));
  assert.equal(node('ia-diff.mjs', [ORIG, REB, `--approved=${wrong}`]).status, 1);
});

test('ia-diff CLI: exit 2 on bad input', () => {
  assert.equal(node('ia-diff.mjs', [ORIG]).status, 2);
  assert.equal(node('ia-diff.mjs', [ORIG, join(tmp, 'nope.json')]).status, 2);
});

test('pure diff: hidden content, moved sections, CTA demoted to a link, meta change', () => {
  const base = {
    meta: [{ key: 'title', value: 'A' }],
    sections: [{ key: '#a', tag: 'section', id: 'a' }, { key: '#b', tag: 'section', id: 'b' }, { key: '#c', tag: 'section', id: 'c' }],
    headings: [], nav: [], links: [], forms: [], images: [],
    ctas: [{ text: 'Buy', href: '/buy', tag: 'a', section: '#a', hidden: false }],
    text: [{ text: 'Hello there friend', section: '#a', hidden: false }],
  };
  const next = {
    ...base,
    meta: [{ key: 'title', value: 'B' }],
    sections: [base.sections[1], base.sections[0], base.sections[2]],
    ctas: [],
    links: [{ text: 'Buy', href: '/buy', section: '#a', hidden: false }],
    text: [{ text: 'Hello there friend', section: '#a', hidden: true }],
  };
  const d = diffIA(base, next);
  const by = Object.fromEntries(d.mustFix.map((m) => [m.id, m]));
  assert.equal(by['meta:title'].status, 'changed');
  assert.equal(by['section:#b'].status, 'moved');
  assert.equal(Object.values(by).filter((m) => m.status === 'moved').length, 1); // LCS: only one section moved
  assert.match(by['cta:Buy -> /buy'].note, /no longer a button/);
  assert.match(by['text:Hello there friend'].note, /now hidden/);
});

test('jaccard is symmetric and bounded', () => {
  assert.equal(jaccard('a b', 'b a'), 1);
  assert.equal(jaccard('Simple pricing', 'Pricing plans'), 1 / 3);
  assert.equal(jaccard('x', 'y'), 0);
});

test('parseColor normalises hex and rgb forms', () => {
  assert.deepEqual(parseColor('#ABC'), { hex: '#aabbcc', a: 1 });
  assert.deepEqual(parseColor('rgb(99, 91, 255)'), { hex: '#635bff', a: 1 });
  assert.deepEqual(parseColor('rgba(99 91 255 / 50%)'), { hex: '#635bff', a: 0.5 });
  assert.equal(parseColor('not a colour'), null);
});

test('checkTokens: pure pass/fail rules', () => {
  const collected = { fonts: { inter: { first: 3, any: 3, available: true }, georgia: { first: 0, any: 4, available: true } }, colors: { '#635bfe': 2 } };
  const r = checkTokens(collected, { fonts: ['Inter', 'Georgia'], colors: ['#635bff', '#000000'] });
  assert.deepEqual(r.fonts.map((f) => f.ok), [true, false]);
  assert.match(r.fonts[1].problem, /fallback/);
  assert.deepEqual(r.colors.map((c) => c.ok), [true, false]); // 1-step rounding is within tolerance
  assert.equal(r.pass, false);
});

test('tokens-check CLI: passes on the rebuilt page, fails on the original', () => {
  const ok = node('tokens-check.mjs', [F('rebuilt.html'), `--tokens=${F('tokens.json')}`, '--headless']);
  assert.equal(ok.status, 0, ok.stdout);
  const bad = node('tokens-check.mjs', [F('original.html'), `--tokens=${F('tokens.json')}`, '--headless']);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /closest on the page: #3366cc/);
});

test('tokens-check CLI: a font named in CSS but not installed fails', () => {
  const t = join(tmp, 'tok.json');
  writeFileSync(t, JSON.stringify({ fonts: ['NoSuchFontWsa123'], colors: ['#635bff'] }));
  const r = node('tokens-check.mjs', [F('font-missing.html'), `--tokens=${t}`, '--headless']);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /not loaded/);
});

test('visual-compare builds the Reference | before | after images', () => {
  const out = join(tmp, 'shots');
  const r = node('visual-compare.mjs', [`--ref=${F('original.html')}`, `--before=${F('original.html')}`, `--after=${F('rebuilt.html')}`, `--out=${out}`, '--headless']);
  assert.equal(r.status, 0, r.stderr);
  for (const v of ['desktop', 'mobile']) {
    const png = readFileSync(join(out, `compare-${v}.png`));
    assert.equal(png.toString('latin1', 1, 4), 'PNG');
    const w = png.readUInt32BE(16);
    assert.ok(w > (v === 'desktop' ? 2000 : 1100), `${v} width ${w}`); // three panes side by side
  }
  assert.ok(existsSync(join(out, 'after-mobile.png')));
});

test('verify.mjs runs the whole loop and fails, then passes after the fix', () => {
  const work = join(tmp, 'work');
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'original-ia.json'), readFileSync(ORIG));
  writeFileSync(join(work, 'tokens.json'), readFileSync(F('tokens.json')));
  const bad = node('verify.mjs', [`--work=${work}`, `--rebuilt=${F('rebuilt.html')}`, '--headless']);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /FAIL {2}IA diff/);
  assert.match(bad.stdout, /PASS {2}Token check/);
  const good = node('verify.mjs', [`--work=${work}`, `--rebuilt=${F('rebuilt-fixed.html')}`, '--headless']);
  assert.equal(good.status, 0, good.stdout);
});

// Moving pages (found restyling a real landing page, 2026-12-01).
test('a typing demo is set aside as still-moving, not saved as content', () => {
  const ia = JSON.parse(readFileSync(extract('moving'), 'utf8'));
  assert.ok(!ia.text.some((t) => t.text.startsWith('What are founders')), 'half-typed text must not be in the list');
  assert.ok(ia.unstable && ia.unstable.some((u) => u.kind === 'text'), 'it is named under unstable');
  assert.ok(ia.text.some((t) => t.text === 'A sentence that never changes.'));
});

test('a line break inside a heading reads as a space', () => {
  const ia = JSON.parse(readFileSync(join(tmp, 'moving.json'), 'utf8'));
  assert.equal(ia.headings[0].text, 'Search what professionals are saying.');
});

test('a scroll fade-in counts as visible; a fade-in stuck at see-through counts as hidden', () => {
  const ia = JSON.parse(readFileSync(join(tmp, 'moving.json'), 'utf8'));
  const h2 = ia.headings.find((h) => h.text === 'Fades in when you scroll here');
  assert.equal(h2.hidden, false, 'the page was scrolled before reading, so it had faded in');
  const stuck = ia.text.find((t) => t.text === 'A fade-in that broke and never shows');
  assert.equal(stuck.hidden, true);
});

test('the motion-on visit lists a fade-in stuck at see-through, and nothing else', () => {
  const ia = JSON.parse(readFileSync(join(tmp, 'moving.json'), 'utf8'));
  assert.deepEqual((ia.neverAppears || []).map((x) => x.text), ['A fade-in that broke and never shows']);
});

test('measure-motion reads exact numbers: keyframe animation, scroll-triggered transition, hover feel', () => {
  const out = join(tmp, 'motion.json');
  const r = node('measure-motion.mjs', [F('interactive.html'), `--out=${out}`, '--headless']);
  assert.equal(r.status, 0, r.stderr);
  const m = JSON.parse(readFileSync(out, 'utf8'));
  const rise = m.animations.find((a) => a.kind === 'css-animation' && a.name === 'rise');
  assert.ok(rise, 'the headline keyframe animation is found');
  assert.equal(rise.duration, 800);
  assert.equal(rise.easing, 'cubic-bezier(0.25, 0.1, 0.25, 1)');
  const slide = m.animations.find((a) => a.kind === 'css-transition' && /Card that slides in/.test(a.element));
  assert.ok(slide, 'the card transition is caught when scrolled to');
  assert.notEqual(slide.startsAtScroll, '0%');
  assert.ok(m.hovers.some((h) => /background-color/.test(h.property) && h.duration === '0.2s'));
});

test('click-capture opens tabs, menus and accordions, and never clicks Buy or a link away', () => {
  const dir = join(tmp, 'clicks');
  const r = node('click-capture.mjs', [F('interactive.html'), dir, '--headless']);
  assert.equal(r.status, 0, r.stderr);
  const c = JSON.parse(readFileSync(join(dir, 'clicks.json'), 'utf8'));
  const opened = c.results.filter((x) => x.ok).map((x) => x.words);
  for (const w of ['Overview', 'Specs', 'Products', 'How does it work?']) assert.ok(opened.includes(w), `${w} was opened`);
  const skipped = c.skipped.map((x) => x.words);
  assert.ok(skipped.includes('Buy now'));
  assert.ok(skipped.includes('Elsewhere'));
  assert.ok(!opened.includes('Buy now'));
  assert.ok(existsSync(c.results.find((x) => x.words === 'Specs').shot));
});
