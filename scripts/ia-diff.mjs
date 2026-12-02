#!/usr/bin/env node
// Diff two IA JSON files (from ia-extract.mjs). Pure Node, no browser.
//
// Usage:
//   node ia-diff.mjs <original-ia.json> <rebuilt-ia.json> [--approved=approvals.json] [--json=report.json]
//
// approvals.json: { "approved": [ { "id": "heading:h2 Simple pricing", "allow": "changed", "reason": "Q3 option A" } ] }
//   allow = changed | missing | moved | any. Ids come from the report's instructions block.
//
// Exit codes: 0 = pass, 1 = something from the original is missing/changed/moved without approval, 2 = bad input.

import { readFileSync, writeFileSync } from 'fs';
import { basename } from 'path';
import { diffIA, renderReport, instructions } from './lib/ia-diff-core.mjs';

const [, , origPath, rebuiltPath, ...flags] = process.argv;
const flag = (n) => { const f = flags.find((x) => x.startsWith(`--${n}=`)); return f ? f.slice(n.length + 3) : ''; };

if (!origPath || !rebuiltPath) {
  console.error('Usage: node ia-diff.mjs <original-ia.json> <rebuilt-ia.json> [--approved=approvals.json] [--json=report.json]');
  process.exit(2);
}

let original, rebuilt, approvals = [];
try {
  original = JSON.parse(readFileSync(origPath, 'utf8'));
  rebuilt = JSON.parse(readFileSync(rebuiltPath, 'utf8'));
  const ap = flag('approved');
  if (ap) {
    const raw = JSON.parse(readFileSync(ap, 'utf8'));
    approvals = Array.isArray(raw) ? raw : (raw.approved || []);
  }
} catch (e) {
  console.error(`ia-diff: cannot read input: ${e.message}`);
  process.exit(2);
}

const diff = diffIA(original, rebuilt, approvals);
process.stdout.write(renderReport(diff, { originalName: basename(origPath), rebuiltName: basename(rebuiltPath) }));

const jsonOut = flag('json');
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ summary: diff.summary, ...instructions(diff) }, null, 2) + '\n');

process.exit(diff.pass ? 0 : 1);
