# webpage-restyle

Clone a website's look onto your own page with one prompt, and keep every word of your content.

> "Make my landing page look like https://www.apple.com"

A Claude Code skill. It opens the site you like in a real Chrome you can watch, scrolls it
frame by frame, opens its menus, tabs and accordions, and measures its exact fonts, colours,
spacing and animation timings. Then it asks you what to take, rebuilds **your** page in that
style, and proves with scripts that none of your headings, buttons, links, forms, images or
sentences were lost — and that everything actually shows up on screen.

---

## What it does

1. **Studies the site you like**
   - screenshots: above the fold, full page, phone size
   - scroll capture: a picture every few percent of the way down, so scroll animations and
     lazy-loaded parts are caught
   - exact animation numbers: how long each one runs, its speed curve, what it changes, and
     where on the page it starts
   - clicks: opens tabs, accordions, dropdown menus and pop-ups (by click, hover or keyboard)
     and pictures what is behind them — never anything that buys, submits, signs up or deletes
   - fonts, colours and spacing, read from the page itself, not guessed from pictures
2. **Studies your page** and writes down everything on it: sections, headings, menu links,
   buttons, forms, images, text.
3. **Asks you** multiple-choice questions: which look, which animations, where.
4. **Rebuilds your page** in your own code with the choices you made.
5. **Proves nothing was lost**: compares the before and after lists, checks the chosen fonts and
   colours are really on the page, checks nothing is stuck invisible, and makes side-by-side
   images of the reference, your page before, and your page after.

It **measures and rebuilds**. It never copies the other site's code, images, logos or fonts.

---

## Requirements

- [Claude Code](https://claude.com/claude-code)
- [Google Chrome](https://google.com/chrome)
- [Node.js](https://nodejs.org) 18 or newer

Works on macOS, Windows and Linux.

## Install

```bash
git clone https://github.com/Rolync217/webpage-restyle.git ~/.claude/skills/webpage-restyle
node ~/.claude/skills/webpage-restyle/scripts/setup.mjs
```

## Use

In Claude Code, in your project:

```
make my landing page look like https://www.apple.com
```

or `/webpage-restyle study https://stripe.com and apply it to my homepage`.

---

## The study Chrome

The skill uses its **own Chrome profile** at `~/chrome-qa-profile`, running **beside** your normal
Chrome — it never quits or touches your regular browser. It only has the logins you give it. If a
site you want to study needs a login, sign in once in that Chrome window; it remembers.

Sites that block automated visits (CAPTCHAs, "verify you are human") are not bypassed: the skill
stops and lets you solve the check yourself in the visible window, then carries on.

## What's inside

```
SKILL.md          the steps Claude follows
references/       question templates and how the checks decide
scripts/          the tools (study, measure, click, check) — Claude runs these, it does not rewrite them
tests/            node --test tests/
```

## License

MIT
