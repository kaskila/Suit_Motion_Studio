# 0037 · An "atelier" look for the sign-in pages

- **Status:** Implemented
- **Date:** 2026-12-18
- **Phase:** 3–4 (pages)

## Context
The sign-in, sign-up and password pages were a plain white card on an empty page. The owner asked for them to look good and artistic. Three directions were offered:
- a tailor's atelier;
- a moving showcase with a 3D-photo loop;
- an editorial, minimal page.

The owner chose the **atelier**, with **no photos**.

## Decision
All four pages share one layout, `app/(auth)/layout.tsx`, which is now a split screen.

- **Left: the atelier panel** (`components/atelier.tsx`):
  - charcoal pinstripe "cloth" made of CSS gradients;
  - the wordmark in Cormorant Garamond, with *Studio* in gold italic;
  - a dashed stitch line and the tagline "From one suit photo to a model, a film, and the words to sell it.";
  - a tailor's pattern draft of a jacket in gold chalk, with chest, waist and hip construction lines. It draws itself line by line as the page loads;
  - the three things the studio makes, numbered I–III;
  - a strip of tailor's tape across the bottom corner.
- **Right: the form**, on a card with a stitched seam just inside its edge. Headings use the same serif.
- **Phones:** the panel becomes a band with the wordmark and tagline, and the form sits below it.
- **Themes:** the artwork is the same in light and dark mode. The form side follows the chosen theme.

## Why
- **No photos:** nothing to license, and no store's work shown to strangers on a public page.
- **Fits the trade:** pinstripe, chalk, pattern draft and tape measure say "tailoring" without words.
- **Light:** the artwork is SVG and CSS only.
  - The font is self-hosted by `next/font` at build time, so no request goes to Google when a page is viewed.
  - The animation is CSS only, and it is off for people whose device asks for reduced motion.

### The stitched entrance (added 2026-12-18)
The owner asked for motion in the headline, and chose this one of four ideas:
- a stitched entrance;
- a rotating tagline;
- a gold sheen;
- following the mouse.

It plays once as the page opens, about 2.5 s in all:
1. At 0.15 s, the letters of "Suit Motion" rise in one by one, from a slight blur.
2. At 0.85 s, *Studio* writes in from left to right.
3. At 1.55 s, a small gold needle sews the dashed seam under it, bobbing as it stitches, then fades.
4. At 2.35 s, the tagline rises in.

Screen readers read the title as one phrase, "Suit Motion Studio". With reduced motion everything shows at once, and the needle is hidden. The timings are in `TIMING` in `components/atelier.tsx`. They were checked by pausing every animation at set moments through Chrome's DevTools protocol and taking screenshots.

## How it was checked
- Typecheck, lint, formatting and `next build` pass.
- Screenshots were taken in headless Chrome:
  - 1440, 1280 and 1024 px wide, in dark mode and in light mode;
  - 390 px wide (a phone), sign-in and sign-up.
- Placement was fixed after the first screenshots:
  - the drawing covered the tagline, so it now shows only from 1280 px wide, at the bottom right;
  - the phone layout overflowed until the grid got a single column.

## Revisit when
- The studio has a logo or brand colours. Then the gold and the wordmark should follow them.
- Stores' own permitted examples become available. A showcase could then sit beside the drawing.
