#!/usr/bin/env node
// Check that the design tokens the user picked (fonts, colours) really show up in the
// rebuilt page's computed styles, and that the fonts actually load.
//
// Usage:
//   node tokens-check.mjs <url|file|folder> --tokens=tokens.json [--headless] [--tolerance=2] [--json=out.json]
// tokens.json: { "fonts": ["Inter"], "colors": ["#635bff", "#0a2540"] }
// Exit: 0 all present, 1 something missing, 2 bad input.

import { readFileSync, writeFileSync } from 'fs';
import { openPage, gotoSettled, toUrl, wantHeadless, flag } from './lib/browser.mjs';
import { collectStyles, checkTokens } from './lib/tokens-core.mjs';

const [, , target, ...flags] = process.argv;
const tokensPath = flag(flags, 'tokens', '');
if (!target || target.startsWith('--') || !tokensPath) {
  console.error('Usage: node tokens-check.mjs <url|file|folder> --tokens=tokens.json [--headless] [--tolerance=2]');
  process.exit(2);
}
let wanted;
try { wanted = JSON.parse(readFileSync(tokensPath, 'utf8')); } catch (e) { console.error(`tokens-check: ${e.message}`); process.exit(2); }

const { page, done } = await openPage({ headless: wantHeadless(flags) });
let collected;
try {
  await gotoSettled(page, toUrl(target));
  collected = await page.evaluate(collectStyles);
} finally { await done(); }

const res = checkTokens(collected, wanted, { tolerance: Number(flag(flags, 'tolerance', '2')) });
const L = ['TOKEN CHECK', ''];
for (const f of res.fonts) {
  L.push(`  ${f.ok ? 'OK  ' : 'FAIL'} font   ${f.font.padEnd(24)} first choice on ${f.firstChoiceElements} text element(s), loaded: ${f.loaded ? 'yes' : 'no'}${f.problem ? '  -- ' + f.problem : ''}`);
}
for (const c of res.colors) {
  L.push(`  ${c.ok ? 'OK  ' : 'FAIL'} colour ${String(c.color).padEnd(24)} used on ${c.elements} element(s)${c.problem ? '  -- ' + c.problem : ''}`);
}
L.push('');
L.push(res.pass ? 'RESULT: PASS. Every chosen font and colour is live on the page.' : 'RESULT: FAIL. Some chosen tokens are not live on the page (see FAIL lines).');
console.log(L.join('\n'));
const jsonOut = flag(flags, 'json', '');
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(res, null, 2) + '\n');
process.exit(res.pass ? 0 : 1);
