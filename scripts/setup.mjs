#!/usr/bin/env node
// Run once after cloning: checks Node and Chrome, and installs this skill's own copy of
// Playwright (the library that drives Chrome). Safe to re-run. macOS, Windows and Linux.

import { spawnSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { findChrome, findPlaywrightPath } from './lib/platform.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let blocked = false;

const major = Number(process.versions.node.split('.')[0]);
if (major >= 18) console.log(`✓ Node.js ${process.version}`);
else { console.log(`✗ Node.js ${process.version} is too old. Install Node 18 or newer from https://nodejs.org`); blocked = true; }

const chrome = findChrome();
if (chrome) console.log(`✓ Google Chrome: ${chrome}`);
else { console.log('✗ Google Chrome not found. Install it from https://google.com/chrome (or set CHROME_PATH).'); blocked = true; }

if (blocked) { console.log('\nFix the items above, then run this again.'); process.exit(1); }

const local = (() => { try { return findPlaywrightPath().startsWith(join(root, 'node_modules')); } catch { return false; } })();
if (local) console.log('✓ Playwright installed');
else {
  console.log('Installing Playwright for this skill...');
  const r = spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) { console.log('✗ npm install failed. Run `npm install` in the skill folder and look at the error.'); process.exit(1); }
  console.log('✓ Playwright installed');
}
console.log('\nAll set. Next: node scripts/chrome-launch.mjs');
