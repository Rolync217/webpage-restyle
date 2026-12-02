# Question round templates (AskUserQuestion)

Rules for every question:
- Open with the situation in one line, then the choice.
- 2-4 options. The recommended one is FIRST and its label ends with "(Recommended)".
- Every option says WHAT changes and WHERE on the user's page (section names from `original-ia.json`).
- Use `multiSelect: true` when options can be combined (animations usually can).
- At most 4 questions per call. Round 1 = look, round 2 = motion + structure.
- Ground every option in what you captured (real font names, hex values, the actual effect you saw in the scroll frames). No generic advice.

## Round 1: the look

```json
{
  "questions": [
    {
      "header": "Typography",
      "question": "The reference uses Söhne for headings and body. Your page uses Arial everywhere. What should your text use?",
      "multiSelect": false,
      "options": [
        { "label": "Inter for all text (Recommended)", "description": "Closest free match to Söhne. Hero headline, all h2/h3, body copy and buttons." },
        { "label": "Inter for headings only", "description": "Hero headline and section titles change; body copy stays Arial." },
        { "label": "Keep my fonts", "description": "No typography change." }
      ]
    },
    {
      "header": "Colours",
      "question": "The reference is navy text #0a2540 on #f6f9fc with a purple accent #635bff. Where should those go?",
      "multiSelect": false,
      "options": [
        { "label": "Full palette (Recommended)", "description": "Page background, text, primary buttons (hero + pricing) and links take the reference colours." },
        { "label": "Accent only", "description": "Only primary buttons and links turn #635bff; backgrounds and text stay yours." },
        { "label": "Keep my colours", "description": "No colour change." }
      ]
    },
    {
      "header": "Layout",
      "question": "The reference puts the hero in two columns (copy left, product image right) and features in cards.",
      "multiSelect": true,
      "options": [
        { "label": "Two-column hero (Recommended)", "description": "Your hero headline, text and both buttons left, your hero image right. Stacks on mobile." },
        { "label": "Feature cards", "description": "Your 'Why teams switch' items become white rounded cards in a 2-column grid." },
        { "label": "Wider spacing", "description": "Section padding goes from ~24px to ~96px like the reference." }
      ]
    }
  ]
}
```

## Round 2: motion and structure

```json
{
  "questions": [
    {
      "header": "Animations",
      "question": "From the scroll capture: headings fade up as they enter, the hero image floats, buttons lift on hover. Which do you want, and where?",
      "multiSelect": true,
      "options": [
        { "label": "Fade-up on section titles (Recommended)", "description": "Every h2 and its first paragraph, once, when scrolled into view. Off for reduced-motion users." },
        { "label": "Button hover lift", "description": "Primary buttons in hero and pricing rise 2px with a shadow on hover." },
        { "label": "Floating hero image", "description": "Slow 6s up-down drift on your hero image." },
        { "label": "No animations", "description": "Static page." }
      ]
    },
    {
      "header": "Structure",
      "question": "Your page goes Hero > Features > Pricing > Signup. The reference puts social proof right after the hero. Change the order?",
      "multiSelect": false,
      "options": [
        { "label": "Keep my order (Recommended)", "description": "Nothing moves. Every section stays where it is." },
        { "label": "Move Signup above Pricing", "description": "Signup form moves up one place. Nothing is removed." }
      ]
    },
    {
      "header": "Headings & nav",
      "question": "The reference uses short, outcome-style section titles. Reword yours?",
      "multiSelect": false,
      "options": [
        { "label": "Keep my wording (Recommended)", "description": "All headings and nav labels stay word for word." },
        { "label": "Reword 'Simple, honest pricing'", "description": "Becomes 'Plans for every team'. Only this heading changes." }
      ]
    }
  ]
}
```

## From answers to files

- Fonts and colours chosen -> `.web-study/tokens.json` (`{"fonts": [...], "colors": ["#hex", ...]}`).
- IA changes chosen -> `.web-study/approvals.json`, one entry per affected item, `reason` naming the question and option.
  - Reworded heading: `{ "id": "heading:h2 <old text>", "allow": "changed" }`
  - Moved section: `{ "id": "section:<key>", "allow": "moved" }` (key from `original-ia.json` sections; ids look like `#pricing`)
  - Removed item (only if the user explicitly picked a removal option): `{ "id": "<kind>:<key>", "allow": "missing" }`
- Visual choices and animations do not go in a file: they are what you build, and they show in the compare images.
