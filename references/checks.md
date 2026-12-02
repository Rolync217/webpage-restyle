# The checks in detail

## What the IA extractor records

Run in the page (`scripts/lib/ia-dom.mjs`), in DOM order. Text is `textContent` with whitespace
collapsed and NBSP / zero-width characters normalised, so CSS such as `text-transform: uppercase`,
new wrappers, new classes and reflowed markup never count as a change.

| Kind | What | Key (identity) | Compared value |
|---|---|---|---|
| `meta` | title, lang, description, og:*, twitter:*, robots, canonical | meta name | content |
| `section` | outermost header / footer / section / article / aside / `main > div` / role=region | `#id`, else first heading, else `(header)` / `(footer)` | order |
| `nav` | links inside `nav` / role=navigation | `text -> href` | |
| `heading` | h1-h6 with their parent heading (the tree) | `h<level> <text>` | |
| `cta` | buttons, role=button, submit inputs, links with btn/button/cta classes or `data-cta`, outside nav | `text -> href` | |
| `link` | every other link outside nav | `text -> href` | |
| `form` | each form | name, id, action, or `form N` | method + action |
| `field` | inputs / selects / textareas (not buttons) | `form/name` | type, label, required |
| `image` | img (Next.js `/_next/image?url=` unwrapped to the file name) | `file [alt=...]` | |
| `text` | p, li, blockquote, figcaption, dt/dd, td/th, label, small, leaf divs/spans with text | the text | |

Links are normalised: same-page `#hash` stays `#hash`; links to the page's own host (and any host
in `--self-hosts`) become paths (`/pricing`); trailing slashes and `index.html` are dropped.
Duplicates are merged (a link in a desktop and a mobile menu counts once, visible if either copy is).
Hidden elements are kept and flagged, so hiding original content is caught. "Hidden" means
`display:none`, `visibility:hidden`, `hidden`/`aria-hidden`, **or fully see-through
(opacity 0)** — a fade-in that never finishes leaves content as unreadable as deleting it.

Before reading, the page is scrolled top to bottom and back (instant jumps, not smooth
glides), so scroll fade-ins and lazy images have appeared. Then it is read **twice, 3 s
apart** (`--gap=<ms>`, `0` = once). Anything that differs between the two reads is still
moving — a typing demo, a carousel, a live counter — and is left out of the list and named
under `unstable` in the IA file, because a half-typed sentence is not content anyone can
promise to keep.

Known limit: a looping demo that pauses when scrolled off screen can pause on a different
frame in the before and after pages (shown on one, hidden on the other). Both reads agree,
so it is not set aside. If the item belongs to a demo, watch it on both pages for one full
loop; if it behaves the same, ask the user to approve it as `changed`.

The JSON has no timestamps or absolute paths: the same page always gives byte-identical output.

## Statuses

| Status | Meaning | Fails the run? |
|---|---|---|
| present | same key, same value, still visible (a link that became a button also counts) | no |
| changed | paired with an edited version (new text, new href, new level, new value, now hidden, CTA demoted to plain link) | yes, unless approved |
| moved | section matched but out of order (sections outside the longest unchanged run) | yes, unless approved |
| missing | nothing on the rebuilt page matches or pairs with it | yes, unless approved |
| added | only on the rebuilt page | no, listed for review |

Pairing of leftovers is greedy by score with fixed tie-breaks (original position, then rebuilt position):
links/nav/CTAs pair on the same href (or the same text), headings on the same level and similar words
or the same position, text blocks on at least 50% word overlap, images on the same file (or same alt).

## Approvals

`approvals.json` = `{ "approved": [ { "id": "<kind>:<key>", "allow": "changed|missing|moved|any", "reason": "..." } ] }`.
The id is printed in the report and in each `mustFix[].approveWith`. An approval only covers the
status it names: approving `changed` does not let the item go `missing`.

## Report shape

```
IA DIFF   original: original-ia.json   rebuilt: rebuilt-ia.json
            existed  present  changed    moved  missing    added approved
meta ... TOTAL
MUST FIX (missing / changed / moved without approval)
  [MISSING] cta      a "Book a demo" -> /demo
             where: section "#hero", after a "Start free trial" -> /signup
APPROVED CHANGES / ADDED
RESULT: PASS | FAIL
=== IA-DIFF INSTRUCTIONS (machine-readable) ===
{ "status", "mustFixCount", "approvedCount",
  "mustFix": [ { "id", "kind", "problem", "action", "original", "now", "where", "detail", "approveWith" } ] }
=== END IA-DIFF INSTRUCTIONS ===
```

Exit codes for every script: 0 pass, 1 check failed, 2 bad input / could not run.

## Token check

`tokens-check.mjs` walks every visible element and records:
- fonts: the first family of `font-family` on elements that hold text (and every listed family),
  then measures whether each family really renders (text width differs from the generic fallbacks,
  or a loaded `FontFace`);
- colours: `color`, `background-color`, border colours (only with a visible border), SVG fill/stroke,
  and colours inside gradients and shadows, all normalised to hex through a canvas.

A chosen font passes when it is the first choice on at least one text element and renders.
A chosen colour passes when at least one element uses it (within `--tolerance`, default 2 per channel).

## Visual compare

`visual-compare.mjs` screenshots each pane at 1440x900 and 390x844 (mobile emulation), or uses PNGs
you shot earlier (`--before=.web-study/shots/before-{view}.png`), then lays them out with the browser
itself into `compare-desktop.png` / `compare-mobile.png` with the labels Reference / Yours (before) /
Yours (after). `--full` takes full-page shots (capped by `--max-height`).
