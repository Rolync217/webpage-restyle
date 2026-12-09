// Where things live on this computer: Chrome, the study Chrome's profile, and Playwright.
// One place for it so every script works the same on macOS, Windows and Linux.

import { createRequire } from 'module';
import { existsSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
import { join, delimiter, dirname } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const skillRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const CDP_PORT = 9222;
export const QA_PROFILE = join(homedir(), 'chrome-qa-profile');

// Chrome's own program file. CHROME_PATH wins if set.
export function findChrome() {
  const env = process.env.CHROME_PATH;
  if (env && existsSync(env)) return env;
  const home = homedir();
  const candidates = [];
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    );
  } else if (process.platform === 'win32') {
    for (const base of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]) {
      if (base) candidates.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else {
    for (const dir of (process.env.PATH || '').split(delimiter)) {
      for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
        candidates.push(join(dir, name));
      }
    }
    candidates.push('/opt/google/chrome/chrome');
  }
  return candidates.find((p) => p && existsSync(p)) || '';
}

// Playwright, in this order:
//   1. $PW, if it points at a Playwright folder (older setups set this)
//   2. this skill's own copy (installed by `npm install` / scripts/setup.mjs)
//   3. the newest copy in the npx cache (where earlier versions of the skill found it)
export function findPlaywrightPath() {
  if (process.env.PW && existsSync(process.env.PW)) return process.env.PW;
  for (const name of ['playwright-core', 'playwright']) {
    try { return dirname(require.resolve(`${name}/package.json`, { paths: [skillRoot] })); } catch {}
  }
  const caches = [
    process.env.npm_config_cache && join(process.env.npm_config_cache, '_npx'),
    join(homedir(), '.npm', '_npx'),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'npm-cache', '_npx'),
    process.env.APPDATA && join(process.env.APPDATA, 'npm-cache', '_npx'),
  ].filter(Boolean);
  let best = '', bestTime = 0;
  for (const cache of caches) {
    let entries = [];
    try { entries = readdirSync(cache); } catch { continue; }
    for (const e of entries) {
      for (const name of ['playwright', 'playwright-core']) {
        const p = join(cache, e, 'node_modules', name);
        try {
          const t = statSync(p).mtimeMs;
          if (t > bestTime) { best = p; bestTime = t; }
        } catch {}
      }
    }
  }
  return best;
}

export function loadPlaywright() {
  const p = findPlaywrightPath();
  if (!p) {
    throw new Error('Playwright not found. Run `node scripts/setup.mjs` in the skill folder first.');
  }
  return require(p);
}
