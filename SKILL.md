---
name: webpage-restyle
description: Use when the user wants another website's look applied to THEIR OWN site or landing page — "make my site look like apple.com", "study https://stripe.com and apply it to my landing page", "restyle my page after this one", "clone this design onto my site", "steal the vibe of X for my homepage", "copy this site's animations". Opens the reference site in a real Chrome, scrolls it frame by frame, opens its menus and tabs, reads its exact fonts, colours and animation timings, asks the user multiple-choice questions, rebuilds their page in that style, and proves with scripts that none of their original content was lost.
---

# webpage-restyle: Study a site, apply it to yours, lose nothing

One prompt: *"make my landing page look like https://www.apple.com"*. You study the
reference, study the user's page, ask what to take, build it, then **prove** with scripts
that every heading, link, button, form field, image and sentence from the original page
is still there and actually appears on screen. You are not done until `verify.mjs` passes.

```
study reference ─► study user's page ─► ASK (multiple choice) ─► build ─► verify ─┐
 shots, scroll,     (save original list      tokens.json            ▲            │
 clicks, motion      + before shots)         approvals.json         └── fix ◄────┘ until PASS
```

**Measure, never copy.** Read the reference's exact numbers (colours, sizes, spacing,
animation durations and speed curves) from the running page and rebuild with them in the
user's own code. Never copy the reference's code files, images, logos or fonts onto the
user's site: those belong to the reference site's owner. A licensed system font (Apple's
SF Pro) is used only through the system font stack (`-apple-system`), never downloaded.

## Setup

```bash
R=~/.claude/skills/webpage-restyle/scripts      # where this skill is installed
node $R/setup.mjs                               # once: checks Node and Chrome, installs Playwright
node $R/chrome-launch.mjs                       # idempotent: the study Chrome on CDP port 9222
```

Works on macOS, Windows and Linux (Claude Code's shell on Windows is Git Bash, so the
commands above run as written). Chrome is found automatically; set `CHROME_PATH` if it lives
somewhere unusual.

The study Chrome is a separate, visible Chrome with its own profile (`~/chrome-qa-profile`),
running alongside the user's normal Chrome. The user watches it work. Every script attaches
to it when it is running, or runs a hidden Chrome with `--headless` (use that for `file://`
pages and in CI). If the study Chrome has no window open, the scripts open a blank one.

Everything for one job goes in a work folder **inside the user's project**:

```bash
W=<user-project>/.web-study ; mkdir -p "$W/shots" "$W/reference"
grep -qx '.web-study/' <user-project>/.gitignore 2>/dev/null || echo '.web-study/' >> <user-project>/.gitignore
```

## Step 1 — Study the REFERENCE site

```bash
REF=https://www.apple.com
node $R/screenshot.js "$REF" "$W/reference/fold.png"
node $R/screenshot.js "$REF" "$W/reference/full.png" --full
node $R/screenshot.js "$REF" "$W/reference/mobile.png" --width=390 --height=844 --full
node $R/extract-tokens.js "$REF" > "$W/reference/tokens.json"        # fonts, colours, spacing, animation tools in use
node $R/scroll-capture.js "$REF" "$W/reference/scroll" --frames=60   # add --lenis if tokens.json says lenis/framer
node $R/measure-motion.mjs "$REF" --out="$W/reference/motion.json"   # every animation as exact numbers
node $R/click-capture.mjs "$REF" "$W/reference/clicks"               # tabs, accordions, menus, pop-ups, opened + pictured
```

What each one gives you:

- **Scroll frames** — a picture every few percent of the way down. Scrolling also makes
  lazy-loaded images and scroll-triggered content appear. Read the frames in order: a section
  that changes between frames at the same scroll position is pinned / scrubbed; text that goes
  dim → bright is a word-by-word reveal; blocks that rise and fade in are entrance animations.
- **motion.json** — each animation's `duration` (ms), `easing` (the speed curve), `delay`,
  `keyframes` (what changes, from what to what) and `startsAtScroll` (how far down the page
  it fires), plus the hover feel of links and buttons and any GSAP tweens. Rebuild effects with
  these numbers, not by eye.
- **clicks/** — one picture per opened tab, accordion, dropdown or pop-up, and `clicks.json`
  with how it opened (click, hover or keyboard) and the open panel's look (background, radius,
  shadow, transition). It never presses anything that could buy, pay, submit, sign up,
  log in/out, delete, download or leave the page; those are listed under `skipped`.

Write down: fonts (real names), the 5–8 colours that matter (background, text, accent,
button), spacing feel, section order, and each animation / hover / click effect with the
section it lives in and its numbers from `motion.json`.

### Login walls

The study Chrome keeps its own logins. If the reference needs one and offers "Continue with
Google", click it and pick the account the user signed into the study Chrome with:

```javascript
await page.getByRole('button', { name: /google/i }).or(page.getByText(/continue with google|sign in with google/i)).first().click();
const popup = await page.waitForEvent('popup', { timeout: 5000 }).catch(() => null);
const auth = popup || page;
await auth.waitForLoadState('networkidle');
await auth.getByText(process.env.QA_GOOGLE_EMAIL || '@gmail.com').click({ timeout: 5000 }).catch(() => {});
```

Take a screenshot after every step and look at it: login flows differ on every site. If the
study Chrome is not signed in yet, ask the user to sign in once in its window.

### Bot walls — stop, do not fight them

```javascript
const blocked = await page.evaluate(() => /are you a robot|verify you are human|unusual traffic|cf-challenge|captcha|access denied/i.test(document.body.innerText));
```

If blocked: screenshot it, tell the user the site is blocking automated visits, and offer the
hand-off — they solve the check in the visible study Chrome, say "done", and you continue.
Never try to get past a CAPTCHA or bot check yourself.

## Step 2 — Study the USER's page (before touching anything)

Accept a live URL, a local folder, or both. For a local project, find how it runs
(`package.json` scripts, a static `index.html`) and start its dev server, or pass the
folder/`.html` path directly to the scripts.

```bash
# 1. The baseline content list. This file is the contract: verify compares against it.
node $R/ia-extract.mjs <USER_PAGE> --out="$W/original-ia.json" \
     --self-hosts=<live-domain>,localhost:3000      # so live and local links compare equal

# 2. "Before" screenshots, desktop + mobile, beside the reference
node $R/visual-compare.mjs --ref="$REF" --before=<USER_PAGE> --out="$W/shots"
```

Do both **before the first edit**. Once the code changes there is no "before" left.
If the user only has a live URL and the code lives elsewhere, ask where the code is.

How the content list is read (so moving parts never cause false alarms):

- With **"reduce motion" switched on**, so demos that respect it show their finished, still
  version instead of a frame caught mid-play.
- After **scrolling the whole page** (instant jumps), so scroll reveals and lazy images exist.
- **Twice, 3 s apart.** Anything that differs between the two reads (a typing demo that
  ignores reduce motion, a carousel, a live counter) is set aside under `unstable`.
- Then a second visit with **motion on** lists under `neverAppears` anything that sits on
  screen but stays see-through: a fade-in that never finishes.

Then read the user's code: which file renders each section, where styles live (Tailwind
config, CSS variables, a theme file), how fonts load. Read `original-ia.json` and list the
page's sections in order, nav, heading tree, CTAs and forms back to yourself. Look for
comments recording the owner's earlier design decisions in the styles you will change; do
not silently overrule them — mention them in the question round.

## Step 3 — Ask before changing anything

Use the **AskUserQuestion** tool. Multiple choice, the **recommended option first** with
"(Recommended)" in its label, 2–4 options per question, at most 4 questions per call,
two calls if needed. Every option names **what** changes and **where** on the user's page.
Full templates: `references/question-round.md`. Cover:

1. **Visual** — typography, colours, layout/spacing, section styling; each with where it goes.
2. **Animations / interactions** — each effect from `motion.json` / the scroll frames / the
   clicks, and which section of the user's page gets it, plus a "none" option.
3. **Information architecture** — section order, nav, heading wording. Default is
   **keep as is**. Never offer to drop content silently: a removal option says exactly what
   disappears.

Turn the answers into two files:

```bash
# fonts/colours the user chose -> checked in the rebuilt page's computed styles
cat > "$W/tokens.json" <<'EOF'
{ "fonts": ["-apple-system"], "colors": ["#1d1d1f", "#f5f5f7", "#0071e3"] }
EOF
# ONLY the content changes the user picked. Ids are "<kind>:<key>" from original-ia.json
cat > "$W/approvals.json" <<'EOF'
{ "approved": [
  { "id": "heading:h2 Simple, honest pricing", "allow": "changed", "reason": "Q3: new pricing heading" },
  { "id": "section:#faq", "allow": "moved", "reason": "Q3: FAQ moved above pricing" }
] }
EOF
```

Id format and every status: `references/checks.md`. Never add an approval the user did not choose.

## Step 4 — Build

Apply only what was chosen, in the user's stack and code style. Hard rules:

- Keep **every** piece of the original information: copy, headings, links (text and target),
  CTAs, forms and fields (names, types, required), images and alt, nav items, meta title and
  description. Restyle around them; move them only if a "moved" was approved.
- Change the look through the project's own system (theme tokens, CSS variables, Tailwind
  config) so the chosen tokens land in computed styles.
- Load real fonts (Google Fonts, `next/font`, `@font-face`) or use a system font stack; a
  font name in CSS without the file is a fail.
- Animations use the reference's numbers from `motion.json` (duration, easing, distance).
- Respect `prefers-reduced-motion` for every animation you add: with it on, nothing is hidden.
- New content (e.g. a testimonials block) only if the user picked it; it shows up as ADDED.

## Step 5 — Verify, fix, repeat until PASS

```bash
node $R/verify.mjs --work="$W" --rebuilt=<USER_PAGE_NOW> --ref="$REF" \
     --self-hosts=<live-domain>,localhost:3000
```

| Check | Fails when |
|---|---|
| Content list | anything in `original-ia.json` is missing, changed, hidden or moved without an approval |
| Everything appears | something sits on screen but never becomes visible on the rebuilt page (and did on the original) |
| Tokens | a chosen font is not the first choice anywhere or not loaded; a chosen colour is on no element |
| Visual | (makes `shots/compare-desktop.png` and `compare-mobile.png`: Reference, Yours before, Yours after) |

When it fails, read the `=== IA-DIFF INSTRUCTIONS ===` block. Each `mustFix` entry has the
original item, what is there now, and `where` it lived. Restore or revert exactly that, then
run `verify.mjs` again. Loop until `ALL CHECKS PASS`.

If you believe a reported change is what the user wants but they did not pick it, **ask**
(AskUserQuestion, "Keep the original (Recommended)" first). Only their answer goes into
`approvals.json`. Never edit `original-ia.json`.

After it passes, look at both compare images and a scroll capture of the rebuilt page, and
judge the look against the reference yourself: the scripts prove nothing was lost; only your
eyes prove it looks right.

## Step 6 — Report

1. The two compare images (show them).
2. What changed, by section, mapped to the answers from Step 3.
3. The final `verify.mjs` summary and the ADDED / APPROVED lists from the IA report.
4. Anything not applied and why.

## Common mistakes

- **Copying the reference's files** (CSS, JS bundles, images, logo, font files) — measure and rebuild instead.
- **Extracting the original list after you started editing** — the baseline must come first.
- **"Fixing" a fail by adding an approval** — approvals come only from the user's answers.
- **Comparing live vs localhost without `--self-hosts`** — every link then looks changed.
- **Hiding original content to make the design fit** (`display:none`) — reported as changed ("now hidden").
- **A fade-in that never finishes** — reported under "Everything appears". Check the last block on the page too.
- **Turning a CTA button into a plain link** — reported as changed; keep it a button.
- **Font named in CSS but never loaded** — token check fails; load the font file.
- **Trusting PASS without looking** — the checks guard content, not taste. Look at the images.
- **Bot walls / CAPTCHAs on the reference** — detect, stop, offer the hand-off.

## Scripts

| Script | Does |
|---|---|
| `setup.mjs` | Checks Node and Chrome; installs the skill's own Playwright (`npm install`). |
| `chrome-launch.mjs` | Starts the study Chrome (own profile, CDP 9222) beside the user's normal Chrome, on any OS. |
| `screenshot.js` | Page → PNG (fold, `--full`, `--width` for mobile). |
| `scroll-capture.js` | N frames scrolling top to bottom (`--lenis` for smooth-scroll sites). |
| `extract-tokens.js` | Fonts, colours, spacing feel, which animation tools the page loads. |
| `measure-motion.mjs` | Every animation as exact numbers: duration, speed curve, delay, keyframes, scroll start; hover feel; GSAP tweens. |
| `click-capture.mjs` | Opens tabs, accordions, menus, pop-ups (click → hover → keyboard), pictures each, skips anything unsafe. |
| `ia-extract.mjs` | Page → content list JSON (sections, heading tree, nav, CTAs, links, forms + fields, images + alt, meta, text), plus `unstable` and `neverAppears`. |
| `ia-diff.mjs` | Two content lists → existed / present / changed / moved / missing / added report + instructions. Exit 1 on unapproved loss. |
| `tokens-check.mjs` | Chosen fonts and colours live in computed styles; fonts actually load. |
| `visual-compare.mjs` | Desktop + mobile "Reference / Yours (before) / Yours (after)" images. |
| `verify.mjs` | Runs all checks for the loop. |

Tests: `node --test tests/` from the skill folder (hidden Chrome; never touches the study Chrome).

## Self-healing on failure

If a step fails: keep going with another approach, track what broke and what worked, finish
the job, then tell the user what failed and propose the exact change to this file. Update it
only after the user says go ahead.
