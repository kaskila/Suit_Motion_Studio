# 0006 · What KIE's extend returns, and how merge handles it

- **Status:** Revised 2026-12-16 (first real Veo 3.1 run). Implemented
- **Date:** 2026-12-15, revised 2026-12-16
- **Phase:** 1

## Context
Google's Veo extend can return the original plus the extension. If it does, joining it to the first clip repeats the first 8 seconds.

## What we found
- **Veo 3 Fast (V5, old `/api/v1/veo/*` API):** testing showed the extend returned only the new 8 s.
- **Veo 3.1 Lite (market jobs API, [0029](0029-veo-3-1-lite.md)):** the first real run (job `98fdc46d`, 2026-12-16) proved the opposite. The extend result (`result_urls[0]`) was a **16.04 s** video: the first clip again (re-encoded, same picture), then the 8 new seconds. Joining it to clip 1 gave a 24 s video whose opening played twice. KIE's docs had described it as the new clip only.

## Decision
`merge` measures the extend clip instead of assuming its length:
- **14 s or longer:** it is already the whole video. It is used **on its own** (still re-encoded, with one music track laid over it). Veo's own stitch also means there is no seam to hide.
- **Shorter:** it is only the new part, and it is joined after clip 1, as before.

The merged video must be between 14 and 20 s, or the step fails. That catches a repeated opening if a provider changes again.

## How it works
`video_1` (0–8 s) → `extend` (from the `video_1` task ID; returns 0–16 s with Veo 3.1) → `merge` (uses the extend alone, or joins both) → `video_qa`.

## How it was implemented
- `merge` in `packages/pipeline/src/steps/local.ts`: `MIN_VIDEO_SECONDS` 14, `MAX_VIDEO_SECONDS` 20. The step output records `extendSeconds` and `clipsJoined` (1 or 2).
- `FakeMedia` reports `extendSeconds` (default 16, as Veo 3.1 does) for the extend clip and `durationResult` for the merged video.
- Tests: `packages/pipeline/test/pipeline.test.ts` (whole extend used alone; an 8 s extend joined to clip 1; a 24 s result fails) and `apps/worker/test/ffmpeg.test.ts` (one 16 s clip, with music and with its own audio).

## Revisit when
Changing the video model or provider. Check the extend clip's length on the first real run.
