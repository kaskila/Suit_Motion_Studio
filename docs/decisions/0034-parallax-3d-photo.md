# 0034 · A free 3D-photo loop on every photo job

- **Status:** Implemented; changed by [0036](0036-3d-photo-on-request.md): the loop is now made only on request, after delivery, and the GIF was fixed for faces
- **Date:** 2026-12-17
- **Phase:** 1 (pipeline), 3–4 (pages)

## Context
The owner asked for a way to turn the generated model photo into a "3D GIF". Four ideas were compared on 2026-12-17:
- a parallax "3D photo" made from a depth map;
- a short AI video orbit;
- a 3D model spinning on a turntable;
- a "wiggle" stereo GIF.

A full 360° spin was also asked about. It needs the back of the suit, which one front photo does not show.

## Decision
- Every photo job gets a free **parallax 3D-photo loop** of the approved model photo: a 6-second MP4 plus a 320 px GIF.
- It is made on the worker with an open depth model and ffmpeg, at no cost per job.
- It never fails a job.
- The settings are those of the prototype the owner approved.

## Why
- **Fidelity:**
  - Only the background moves; the model's pixels are never redrawn or moved. The suit stays exactly as image QA approved it, so no new check is needed.
  - The AI video orbit and the 3D model both invent the sides and back of the suit.
- **Cost:**
  - The depth model and ffmpeg run on the worker, so a loop costs nothing.
  - The AI video orbit would cost about $0.15 or more per job.
- **Looks:**
  - The prototype on three real photos showed clean depth and no ghosting.
  - The "wiggle" GIF looks jittery and dated.
  - Single-photo 3D models turn clothes soft and plastic.
- **Format:** GIF has 256 colours and large files, and most social platforms do not take it. So the loop is delivered as an MP4, with the GIF for websites and email.
- **Depth model:** Depth Anything V2 **Small**. It is Apache-2.0, so commercial use is allowed; the larger sizes are non-commercial. It runs on a CPU in about 2–5 s.

## How it works
1. **Depth.** A child process runs Depth Anything V2 Small on the approved image, scaled to at most 1080 px wide.
   - Running it in its own process returns its memory (about 250 MB) as soon as it finishes.
   - Turning off onnxruntime's memory arena brought the peak down from about 630 MB to about 256 MB, which fits Railway's 0.5 GB alongside the worker.
2. **Layers.**
   - **Threshold:** Otsu's method splits the depth histogram into near and far. The threshold then moves 45% of the way towards the near group's typical depth, so the cut runs close around the person rather than across the floor in front of the background. That floor cut was the cause of a smudge on the road line in testing.
   - **Foreground:** the person and anything as near, with a soft edge.
   - **Background plate:** the image with the foreground area (grown by about 15 px) filled from the surrounding background, by averaging at growing scales. Backgrounds are usually soft-focus, so the fill is hardly visible.
3. **Motion.** The worker computes each frame itself (`renderFrame`), and ffmpeg only encodes them.
   - The background plate moves on a small ellipse: horizontally about 5.2% of the width at most, and vertically 35% of that.
   - Each pixel moves in proportion to how far its depth is from the threshold. The movement follows sine and cosine waves, so the 6-second loop ends where it starts.
   - The still foreground is laid on top, then the whole frame is zoomed 5%, with a slow 1.5% "breath", so the moved edges never show.
   - Every lookup is bilinear, so pixels move by fractions of a pixel.
   - **Smoothness:** the owner's first review asked for slower, smoother movement.
     - The first version used ffmpeg's `displace` filter, which moves whole pixels only; at the slower speed that showed as stepping.
     - Rendering that version at double size fixed the stepping, but took about 280 s per photo.
     - The bilinear render does about 20–30 s on the laptop.
4. **Outputs:**
   - MP4: H.264, CRF 18, 30 fps, about 0.7–1 MB.
   - GIF: 320 px wide, 15 fps, a palette made for the clip, only the changed area stored per frame, about 6.5 MB. At 360 px it was 8.3 MB.
5. **Pipeline.**
   - The new step `parallax` sits between `image_qa` and `captions` on photo jobs; video jobs do not have it.
   - The two outputs are stored as `parallax_video` and `parallax_gif` assets and become final at delivery.
   - **If anything fails,** the step still succeeds with `skipped: true` and the reason, and the job carries on without the loop. Examples: a missing model, an unreadable image, an ffmpeg error.
6. **Delivery:**
   - The email gets a "3D photo loop" link.
   - Telegram gets the MP4 (not the GIF, which is the same loop).
   - The job pages play the loop by itself, with MP4 and GIF download links.

The 360° spin was not built. It needs a photo of the suit's back: an optional second upload, and HappyWan's reference mode. That would be a paid video feature for later.

## How it was implemented
- **Config:** `packages/config/src/constants.ts`:
  - `PARALLAX` (model, length, motion, zoom, GIF size);
  - `MODELS_FOLDER`;
  - the `parallax` lease (600 s, to allow for a first-run download).
- **Database:** `packages/db`:
  - `step_kind` gains `parallax`, and `asset_kind` gains `parallax_video` and `parallax_gif`;
  - migration `0003_parallax.sql`.
- **Pipeline:**
  - the photo flow in `flow.ts`;
  - `ParallaxMaker` / `ParallaxLoop` in `deps.ts`;
  - the `parallax` step and `parallaxAssets` in `steps/local.ts`;
  - delivery (finals, email link) and `telegram.ts` (the MP4 is sent, not the GIF);
  - `FakeParallax` for tests and fake mode.
- **Worker:**
  - `apps/worker/src/parallax.ts`: `DepthParallax`, `depthThreshold` and `buildLayers`;
  - `parallax-depth.mjs`: the depth child process;
  - `prefetch-models.ts`, which the Dockerfile runs so the model is in the image;
  - new dependencies `@huggingface/transformers` and `sharp`;
  - in `pnpm-workspace.yaml`, the install scripts of `onnxruntime-node` and `protobufjs` are not allowed: the CPU binaries ship in the package.
- **Web:** the step label, the asset labels, an auto-playing preview, MP4 and GIF links, and `parallax` in the admin's "run again from" list.
- **Changed after review (2026-12-17):** 4 s became 6 s, the GIF went from 360 px at 12 fps to 320 px at 15 fps, and the ffmpeg `displace` render was replaced by the bilinear frame render.
- **Tests:**
  - **pipeline:**
    - a photo job delivers the loop;
    - a failure is skipped and the job is still delivered;
    - video jobs have no loop;
    - Telegram sends the MP4 only.
  - **worker** (`parallax.test.ts`, with a drawn depth map instead of the model):
    - the threshold and the layers;
    - with real ffmpeg, the model's pixels are identical in the two opposite frames while the background moves.
- **Prototype outputs:** in `out/parallax-prototype/` (git-ignored), including the first try that showed ghosting.

## Revisit when
- Stores ask for more movement. A paid AI-video orbit could be an upgrade.
- A photo of the suit's back becomes part of the upload, for a real 360°.
- Railway memory is tight. Use a hosted depth API instead (about $0.001 per image).
- A photo shows the cut through the floor or a visible fill. Tune `THRESHOLD_TOWARDS_NEAR` or the fill.
