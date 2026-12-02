#!/usr/bin/env node
// One command for the build -> check -> fix loop. Runs every check that has its inputs,
// prints each report, and exits non-zero if any check fails.
//
// Usage:
//   node verify.mjs --work=<project>/.web-study --rebuilt=<url|file|folder>
//        [--ref=<url>] [--headless] [--self-hosts=mysite.com,localhost:3000] [--no-visual]
//
// Reads from the work folder (written earlier in the flow):
//   original-ia.json   IA of the user's page BEFORE any edit      (required)
//   approvals.json     changes the user approved in the question round (optional)
//   tokens.json        fonts/colours the user picked                (optional -> token check)
//   shots/before-desktop.png, shots/before-mobile.png             (optional -> visual compare)
// Writes: rebuilt-ia.json, ia-report.json, tokens-report.json, shots/compare-*.png

import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { flag } from './lib/browser.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const flags = process.argv.slice(2);
const work = resolve(flag(flags, 'work', '.web-study'));
const rebuilt = flag(flags, 'rebuilt', '');
if (!rebuilt) {
  console.error('Usage: node verify.mjs --work=.web-study --rebuilt=<url|file|folder> [--ref=<url>] [--headless] [--self-hosts=...]');
  process.exit(2);
}
const pass = flags.filter((f) => f === '--headless' || f.startsWith('--self-hosts='));
const at = (f) => resolve(work, f);
const run = (script, args) => {
  const r = spawnSync(process.execPath, [resolve(here, script), ...args], { stdio: 'inherit' });
  return r.status;
};

const results = [];
if (!existsSync(at('original-ia.json'))) {
  console.error(`Missing ${at('original-ia.json')}. Extract the ORIGINAL page's IA before editing anything.`);
  process.exit(2);
}

console.log('\n==================== 1/3  INFORMATION ARCHITECTURE ====================\n');
let code = run('ia-extract.mjs', [rebuilt, `--out=${at('rebuilt-ia.json')}`, ...pass]);
if (code !== 0) { console.error('IA extraction of the rebuilt page failed.'); process.exit(2); }
const diffArgs = [at('original-ia.json'), at('rebuilt-ia.json'), `--json=${at('ia-report.json')}`];
if (existsSync(at('approvals.json'))) diffArgs.push(`--approved=${at('approvals.json')}`);
code = run('ia-diff.mjs', diffArgs);
results.push(['IA diff', code]);

// Things that sit on screen but never become visible (a fade-in that never finishes).
// Only NEW ones fail: if the original page already had them, the restyle did not cause them.
const read = (f) => JSON.parse(readFileSync(at(f), 'utf8'));
const was = new Set((read('original-ia.json').neverAppears || []).map((x) => `${x.tag}|${x.text}`));
const stuckNow = (read('rebuilt-ia.json').neverAppears || []).filter((x) => !was.has(`${x.tag}|${x.text}`));
console.log('\nNEVER APPEARS (on screen, but still see-through after every look)\n');
if (stuckNow.length) {
  for (const x of stuckNow) console.log(`  FAIL  <${x.tag}> "${x.text}"`);
  console.log('\nEach of these is invisible on the rebuilt page. Fix the fade-in / reveal that should show it.');
} else console.log('  OK   everything that comes on screen becomes visible');
results.push(['Everything appears', stuckNow.length ? 1 : 0]);

console.log('\n==================== 2/3  DESIGN TOKENS ====================\n');
if (existsSync(at('tokens.json'))) {
  code = run('tokens-check.mjs', [rebuilt, `--tokens=${at('tokens.json')}`, `--json=${at('tokens-report.json')}`, ...pass]);
  results.push(['Token check', code]);
} else {
  console.log('(skipped: no tokens.json in the work folder)');
}

console.log('\n==================== 3/3  VISUAL COMPARE ====================\n');
const ref = flag(flags, 'ref', '');
if (!flags.includes('--no-visual') && ref) {
  mkdirSync(at('shots'), { recursive: true });
  const before = existsSync(at('shots/before-desktop.png')) ? at('shots/before-{view}.png') : '';
  const args = [`--ref=${ref}`, `--after=${rebuilt}`, `--out=${at('shots')}`, ...pass.filter((f) => f === '--headless')];
  if (before) args.splice(1, 0, `--before=${before}`);
  code = run('visual-compare.mjs', args);
  results.push(['Visual compare (made the images; look at them)', code]);
} else {
  console.log('(skipped: pass --ref=<reference url> to build the side-by-side images)');
}

console.log('\n==================== SUMMARY ====================');
for (const [name, c] of results) console.log(`  ${c === 0 ? 'PASS' : 'FAIL'}  ${name}`);
const failed = results.some(([, c]) => c !== 0);
console.log(failed
  ? '\nNOT DONE. Fix what the FAIL reports say (the IA-DIFF INSTRUCTIONS block lists each item), then run verify again.'
  : '\nALL CHECKS PASS. Now Read the compare images and judge the look yourself before telling the user.');
process.exit(failed ? 1 : 0);
