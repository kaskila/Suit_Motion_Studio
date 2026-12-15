# 0006 · KIE extend returns only the new 8 seconds

- **Status:** Accepted (confirmed by testing)
- **Date:** 2026-12-15
- **Phase:** 1

## Context
Google's Veo extend can return the original plus the extension. If KIE did the same, merging would repeat the first 8 seconds.

## Decision
Confirmed: KIE's `veo/extend` returns only the new 8 s clip. The `merge` step joins clip 1 and clip 2.

## How it works
`video_1` (0–8 s) → `extend` (8–16 s, from the `video_1` task ID) → `merge`.

## How it was implemented
Not implemented yet (Phase 1).

## Revisit when
Changing the video model or provider. Test again.
