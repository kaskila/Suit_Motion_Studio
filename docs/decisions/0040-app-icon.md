# 0040 · The app icon: a jacket's lapels

- **Status:** Implemented
- **Date:** 2026-12-18
- **Phase:** 3–4 (pages)

## Context
The website had no icon, so browser tabs, bookmarks and phone home screens showed a blank page. A tab icon appears at 16–32 pixels, where fine detail and letters disappear.

## Decision
1. **The design:**
   - the V of a suit jacket's peaked lapels, with one button, on a rounded charcoal tile;
   - the colours are those of the atelier sign-in pages ([0037](0037-atelier-sign-in.md)): charcoal cloth `#181716`, light jacket `#ece8e1`, and gold chalk `#c9a96a` on the lapel edges;
   - the button is in the app's emerald `#10b981`.
   The owner picked it over a serif monogram, a needle and thread, and a jacket with a play mark.
2. **Three files in `apps/web/src/app/`**, which Next.js links in every page by itself:

   | File | Used for |
   | --- | --- |
   | `icon.svg` | browser tabs and bookmarks, sharp at any size |
   | `favicon.ico` | older browsers (16 and 32 px) |
   | `apple-icon.png` | phone home screens, 180 px and square, because iPhones round the corners themselves |

3. **`icon.svg` is the only drawing.** The PNG and the ICO are made from it by `pnpm.cmd --filter @sms/worker run make-web-icons` (`apps/worker/src/make-web-icons.ts`). The script lives in the worker because the worker already has sharp.

## Why
- **It reads at 16 px:** a light V on a dark tile, with a green dot, still looks like a jacket, on light and dark browser themes alike.
- **The same look as the sign-in pages**, so the tab and the first page belong together.
- **No new packages or settings**, and nothing runs when the site does: the files are static.

## How it was tested
- The icon was rendered at 16, 32, 64 and 180 px on white and dark backgrounds, and checked by eye.
- The dev server serves all three files, and the sign-in page links them: `icon`, `icon` (ICO) and `apple-touch-icon`.
- `next build` lists `/icon.svg` and `/apple-icon.png` as static files.
- Running the script again gives byte-identical files.

## Revisit when
- **Stores want to add the site to their phone like an app.** Then add `app/manifest.ts`, with 192 and 512 px icons made by the same script.
- **A real logo is designed.** Then replace `icon.svg` and run the script again.
