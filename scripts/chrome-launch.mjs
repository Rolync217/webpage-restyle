#!/usr/bin/env node
// Start the study Chrome: a separate Chrome profile (~/chrome-qa-profile) with remote control
// on port 9222, running beside the user's normal Chrome. Works on macOS, Windows and Linux.
// Re-running is safe: if it is already up, it says so and stops.
//
// Usage: node chrome-launch.mjs [port]

import { spawn } from 'child_process';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { findChrome, QA_PROFILE, CDP_PORT } from './lib/platform.mjs';

const port = Number(process.argv[2] || CDP_PORT);
const up = async () => {
  try { return (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) })).ok; }
  catch { return false; }
};

if (await up()) {
  console.log(`Study Chrome already running on port ${port}`);
  process.exit(0);
}

const chrome = findChrome();
if (!chrome) {
  console.error('Google Chrome not found. Install it from https://google.com/chrome, or set CHROME_PATH to its program file.');
  process.exit(1);
}

const firstRun = !existsSync(join(QA_PROFILE, 'Default'));
mkdirSync(QA_PROFILE, { recursive: true });
// A different --user-data-dir makes Chrome run this as its own instance, beside any normal
// Chrome window. Nothing of the user's is closed or touched.
const child = spawn(chrome, [
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${QA_PROFILE}`,
  '--no-first-run',
  '--no-default-browser-check',
  'about:blank',
], { detached: true, stdio: 'ignore' });
child.unref();

for (let i = 0; i < 30 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500));
if (!(await up())) {
  console.error('Chrome started but is not answering on port ' + port + ' yet. Wait a few seconds and run this again.');
  process.exit(1);
}
console.log(`Study Chrome ready on port ${port}`);
if (firstRun) {
  console.log('\nFirst run: this Chrome has a fresh profile. If a site you study needs a login,');
  console.log('sign in once in the window that just opened; it is remembered after that.');
}
