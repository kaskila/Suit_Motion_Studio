# 0029 · Video on Veo 3.1 Lite through KIE's market jobs API

- **Status:** Implemented (not yet run for real)
- **Date:** 2026-12-16
- **Phase:** 1

## Context
The video steps were built on the API the V5 workflow used: `POST /api/v1/veo/generate` with model `veo3_fast`, `POST /api/v1/veo/extend`, polled at `/api/v1/veo/record-info`. KIE's current documentation (read 2026-12-16) says:
- `veo3_fast` and `veo3` (Quality) were withdrawn on 2026-12-09. Veo 3.1 Lite is the tier left.
- Veo 3.1 runs through the same market jobs API as images.

The old calls would have failed on the first real video job.

## Decision
- **Start:** `POST /api/v1/jobs/createTask` with
  - `model: "veo-3-1"`
  - `input.model: "veo3_lite"`
  - `generation_type: "FIRST_AND_LAST_FRAMES_2_VIDEO"`, with the approved image as the first frame
  - `aspect_ratio: "9:16"`, `resolution: "720p"`, `duration: 8`, `enable_translation: true`
- **Extend:** `POST /api/v1/jobs/createTask` with `model: "veo/extend"` and `input: { task_id, prompt, model: "lite" }`.
- **Polling:** both tasks are polled at `GET /api/v1/jobs/recordInfo`, like images.

## Why
- It is the only Veo tier KIE still offers.
- One API for images and videos: one submit function, one poll function, one parser.
- **720p, not 1080p:** extend always returns a 720p clip, so a 1080p first half would not match the second. 1080p would also cost 5 more credits per clip.
- **Corrected by the first real run:** the docs suggested extend returns only the new clip, but `result_urls[0]` is the whole 16 s video (the first clip again, then the new part). `merge` now uses it on its own; see [0006](0006-kie-extend-returns-8s.md).

## How it works
- Prices, in credits (1 credit ≈ $0.005 at the standard top-up):
  - image: 6 credits (measured on 2026-12-16: balance 432 → 426)
  - Veo 3.1 Lite at 720p: 30 credits (kie.ai pricing)
  - extend: 30 credits, measured 2026-12-16 (balance 426 → 360 for one image, one start and one extend: 6 + 30 + 30)
- A video job is about 66 KIE credits (about $0.33) if nothing is redone.
- A Veo 3.1 result may be `{ resultUrls }` or `{ data: { result_urls, origin_urls } }`. Both are read, with `result_urls` preferred.

## How it was implemented
- `packages/providers/src/kie.ts`: one `createTask`, one `poll`, `parseJobRecord` and `urlsFrom` for both images and videos. The old `parseVideoRecord` and its fixtures are gone.
- `packages/config/src/constants.ts`: `KIE.videoModel`, `videoTier`, `extendModel`, `extendTier` and `videoResolution`; `KIE_CREDIT_USD_MICROS`; and prices in credits.
- Tests: `packages/providers/test/kie.test.ts`. The exact start and extend request bodies, one poll endpoint for both kinds, both result shapes, failure, error code.
- **To check on the first real run:** the exact `resultJson` shape for Veo 3.1, the extend price, and whether the callback body carries `data.taskId` like the image callback. Record the answers as `*.recorded.json` fixtures.

## Revisit when
KIE brings back a faster tier, or stores ask for 1080p. Then upscale both clips with KIE's "Get 1080p" or after the merge.
