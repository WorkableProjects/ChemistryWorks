# ChemistryWorks public site design system: "Night Lab" (2027 overhaul)

This is the visual system for the public site: Home, Services, Staff and Log in. It later becomes the base for ChemWorks, then ChemSIS and Chem Scheduler (plan steps 5 to 7 in `plans/chemistryworks-public-site-and-design-system.md`).

- Tokens: `css/site-tokens.css`. This is the only file besides `base.css` and `print.css` that may hold hex values (`brand-names.test.mjs`).
- Components: `css/site.css`. It uses tokens only, puts every class under `.site` and prefixes it `site-`, so the app's CSS is untouched.
- Motion layer: `js/site.js`. It handles the nav state, the phone menu, the hero pause button and the expanding frame.
- Live reference: `/docs/design-system/chemistryworks-site.html`. Run `npm start` to open it.

## Hierarchy

```text
Main website (public: Home, Services, Staff, Log in)
  └── ChemWorks (tests, practice, class hub)
       ├── Chem Scheduler (peer tutoring)
       └── ChemSIS (gradebook)
```

All three products sit on one Google sign-in. Each product keeps its own mark (`assets/brand/`, `cs/`, `sis/`), and all of them share this colour system. Products are told apart by their marks, not by new colours.

## Direction

- **Product:** a chemistry platform for one school's classes: tests that understand formulas, peer tutoring, and a gradebook.
- **Audience:** high school chemistry students first (often on a phone), then teachers and tutors.
- **Character:** exact, nocturnal, quietly confident.
- **World:** a lab at night. Dark glass, a teal liquid lit from inside, and the graduation marks on a burette.
- **The one moment:** the hero flask. It's the ChemWorks mark redrawn as hairlines, drawn once on load. After that, a point of teal light runs along the glass, bubbles rise and the molecule sways. It stays still but alive, like the X reference.
- **Second moment (long pages only):** the expanding frame. Real product UI sits in a rounded frame and widens to full bleed as its section scrolls, like the Anthropic hero.
- **Signature:** the graduation tick. A 10 × 2 px teal mark sits before every fact or figure set in Plex Mono (`.site-fact`). It's the same idea as Chem Scheduler's `.cs-time`, so the whole suite reads as one family.

### References and what each one gave

| Reference | Taken | Not taken |
|---|---|---|
| Anthropic home | Pill nav links, a framed hero that expands, cards with hairline detail rows, dark footer with accordion columns, paper reading sections | Its cream and serif palette, its imagery |
| X sign-in | Half-split hero: copy and actions on the left, a big outline mark on the right that stays still but alive; pill buttons in paper on ink | Its black-and-white palette, the sign-in form layout |
| T3 Code | A strict three-colour rule; a final CTA band before the footer | Moving testimonials (skipped: there are no approved quotes) |

### Review against generic AI looks

- *Near-black with an acid accent* is the closest generic cluster. The ground here is tinted navy taken from the logo, not neutral black, and teal is the logo's own colour. Teal glows only on the hero light, nowhere else.
- *SaaS card kit:* the cards follow the Anthropic structure (meta row, title, body, hairline rows with links), not icon, title, text.
- *Template check:* swap in another product's name and the page no longer fits. The flask drawing, the burette tick and the formula facts belong to this product.

## Colour

Three colours: **ink**, **teal** and **paper**. Every other value is a step of one of them. The site is dark first. Paper is for reading sections (services, staff bios): one or two per page, never back to back. The logo navy `#00224F` returns as the full-bleed band of the final CTA.

| Token | Hex | Use |
|---|---|---|
| `--ink-950` | `#040D1A` | Page |
| `--ink-900` | `#0A1A2F` | Cards, nav pill, footer |
| `--ink-850` | `#102641` | Hover and current surfaces |
| `--ink-brand` | `#00224F` | Final CTA band |
| `--ink-control` | `#5B7090` | Control edges on ink |
| `--on-ink` / `-2` / `-3` | `#E9EEF5` / `#A3B3C8` / `#8A9CB5` | Text roles on ink |
| `--teal` | `#01A9AE` | Fills, strokes, dots, the tick |
| `--teal-hi` | `#3FD0D4` | Teal text and links on ink, the hero light |
| `--teal-ink` | `#00777B` | Teal text on paper |
| `--paper` / `--paper-raised` | `#F2F5F8` / `#FFFFFF` | Reading sections, cards on paper |
| `--on-paper` / `-2` | `#07172B` / `#465A74` | Text roles on paper |

**Contrast** (computed with WCAG 2.1):

| Pair | Ratio |
|---|---|
| On ink, on page / on raised / on hover | 16.7 / 15.0 / 13.1 |
| On ink 2, on page / raised / hover | 9.1 / 8.2 / 7.2 |
| On ink 3, on page / raised / hover | 7.0 / 6.2 / 5.5 |
| Teal hi, on page / brand navy | 10.4 / 8.3 |
| Teal `#01A9AE` on page | 6.8 (on paper it is 2.9, so never use it for text there) |
| Paper button text (ink on `#E9EEF5`) | 16.7 |
| On paper / on paper 2 | 16.5 / 6.5 |
| Teal ink on paper / white | 4.9 / 5.4 |
| Control edge on page | 3.9 |

## Type

- **Plus Jakarta Sans** (the wordmark's face) for everything: 400 for body text, 500 for labels and buttons, 600 for headings. 700 and above are never used.
- **IBM Plex Mono 500** for facts, figures, times and formulas, always with tabular numbers and always after the tick.
- **Display L** (hero): 44 to 72 px, line height 0.98, tracking −0.035em. **Display S** (section heads): 36 to 56 px, −0.03em. Other sizes: 12, 14, 16, 18, 20, 24, 32.
- Sentence case everywhere. No all-caps labels, no italics, no exclamation marks. Headings balance their lines (`text-wrap: balance`).

## Space, layout, shape

- **Grid:** 4 px steps: 4, 8, 12, 16, 24, 32, 48, 64, 96, 128.
- **Wrap:** 1280 px, with a fluid gutter from 20 to 48 px. Left and right edges are always equal.
- **Sections:** each one fills one or two screens at 1440 × 900. The hero sits alone on the first screen.
- **Breakpoints:** 1440, 1024, 860 (the nav collapses and the hero stacks), 760, 390, 320.
- **Radius:** tags 6, controls 10, cards 16, panels 24, buttons as pills (as on X).
- **Depth:** on ink, surface steps and hairlines only. On paper, one soft neutral shadow.

## Motion

| What | How |
|---|---|
| Curves | `--ease` `cubic-bezier(0.2,0,0,1)` for UI; `--ease-out` `cubic-bezier(0.16,1,0.3,1)` for entrances and the moments |
| Durations | 150, 200 and 300 ms for UI; 900 ms for the entrance; 2.2 s to draw the flask |
| Hero entrance | Copy rises 12 px in an 80 ms stagger, once. The flask strokes draw themselves once |
| Hero loop | The light runs once every 7 s, bubbles take 4 to 5 s, the molecule sways ±5° over 9 s. A **pause button** is always visible |
| Expanding frame | `clip-path` inset goes from gutter and 24 px radius to full bleed, driven by scroll inside its own section only |
| Hover | Buttons rise 1 px and press to 98%, their arrow nudges 2 px; linked cards lift 2 px; links draw their underline; footer chevrons rotate |
| Never | Fading cards in on scroll, parallax on text, scroll-jacking, glows except the hero light, tilt, carousels |
| Reduced motion | Everything rests. The flask shows fully drawn with no light, and the frame shows at full bleed with no pinning |

Only `transform`, `opacity`, `clip-path`, colour and `stroke-dashoffset` are animated.

## Components

| Class | Notes |
|---|---|
| `.site-nav` (`__brand`, `__links`, `__end`, `__login`, `__menu`) | Sticky with a blur. A hairline appears once you scroll. Under 860 px it becomes a full-screen menu with `aria-expanded` and closes on Esc |
| `.site-btn` `--ghost` `--teal` `--sm` | Paper pill on ink by default, ink pill on paper. 48 px tall, 40 px for `--sm` |
| `.site-link` | Teal text with an underline that draws on hover |
| `.site-tag` | Neutral chip; colour lives only in its 6 px dot |
| `.site-fact` | Plex Mono fact with the signature tick |
| `.site-hero` (`__grid`, `__copy`, `__actions`, `__facts`, `__art`, `__pause`) + `.flask-*` | Half split; stacks under 860 px with the art after the actions |
| `.site-expand` (`__stick`, `__frame`) | Real product screenshot or live UI only |
| `.site-cards` + `.site-card` (`__meta`, `__mark`, `__rows`, `__row`) | Three columns, one on phones |
| `.site-paper` + `.on-paper` | Light reading section; it switches the focus ring and the button colours |
| `.site-cta` | Logo-navy band with a centred head and two actions |
| `.site-footer` (`__grid`, `__base`) | Native `<details>` columns |
| `.site-skip`, `.site-sr` | Skip link (the first Tab stop) and visually hidden text |

**Icons:** Lucide paths inline, 1.75 stroke, 14 to 18 px, in the colour of the text next to them. No emoji.

**Focus:** a 2 px ink gap, then a 2 px teal ring (`--focus`). On paper the ring uses teal ink.

## Copy rules

- Plain and specific: say what a student or teacher gets. For example: "Tests that understand formulas", "Book a tutor from a failed result".
- Buttons are a verb plus an object: "Book tutoring", "Log in with Google", "Open ChemSIS".
- No invented numbers, quotes, prices or staff. Facts come from the README, such as 10 game modes, offline mode and Google Classroom sync. Staff profiles wait for approved material.
- No testimonials section until real, approved quotes exist.

## Quality gates (chunk 1, checked on the reference page)

| Gate | Result |
|---|---|
| Text contrast is AA or better on ink and paper | Pass (table above) |
| Two families; weights 400, 500 and 600 | Pass |
| Three colours; no gradients or glows except the hero light | Pass |
| No horizontal overflow at 1440 and 390 | Pass |
| No console errors | Pass |
| Reduced motion rests and nothing stays hidden | Built in CSS, still to check in the browser in chunk 2 |
| tasteskill finish gate, axe and 320 px walk | Chunk 2 (public shell) |
