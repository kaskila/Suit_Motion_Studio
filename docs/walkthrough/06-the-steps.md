# 06 · The steps

The steps a job runs come from `flowFor` in `packages/pipeline/src/flow.ts`:

| Job | Steps |
| --- | --- |
| Photo | analyze → image → image_qa → captions → deliver |
| Video | analyze → image → image_qa → video_1 → extend → merge → video_qa → captions → deliver |
| Video from a ready image (`--direct`) | analyze → image_qa → video_1 → extend → merge → video_qa → captions → deliver |

Code: `packages/pipeline/src/steps/local.ts` (steps run in the worker) and `steps/tasks.ts` (paid provider tasks). The prompt texts are in `packages/prompts/src/`; version 1 of each is copied into the `prompt_version` table so later versions can be tried without a code change.

## 1. analyze

- **Uses:** OpenAI or Claude, with the store photo; prompt `suit_analysis`.
- **Does:** writes a **SuitSpec**: main colour, pattern, lapel style, buttons, fit, notable details. Every later prompt and both judges use it.
- **Fails:** retried twice for temporary errors.

## 2. image

- **Uses:** OpenAI or Claude to write the image prompt (`image_prompt`), then KIE `gpt-image-2-image-to-image`.
- **Does:** submits the task (submit protocol), polls every 30 s, and copies the result into R2 as a `generated_image`.

## 3. image_qa

- **Uses:** OpenAI or Claude with both photos; prompt `image_judge`.
- **Does:** the judge scores six aspects from 0 to 10. **Code** turns them into one score (`packages/pipeline/src/qa.ts`), so the judge can't change the rules:

  | Aspect | Weight |
  | --- | --- |
  | colour | 30% |
  | pattern | 20% |
  | lapel | 15% |
  | buttons | 15% |
  | fit | 10% |
  | defects | 10% |

  Pass: score ≥ 80 **and** colour ≥ 7 ([0010](../decisions/0010-qa-score-in-code.md)). For a `--direct` job (the store sent a ready model photo) only defects are checked.
- **Fails:** a new image, up to 3 in total; then review.

## Extra: parallax, the 3D photo (on request, after delivery)

- **When:** only when the store or the admin presses **Make a 3D photo** on a delivered job, photo or video ([0036](../decisions/0036-3d-photo-on-request.md)). The job stays delivered; no credits, no new email or Telegram message.

- **Uses:** Depth Anything V2 Small, an open depth model (Apache-2.0), run on the worker's CPU in a short-lived child process (`apps/worker/src/parallax-depth.mjs`). Then `sharp` for the layers, the worker itself for the frames, and ffmpeg to encode them (`apps/worker/src/parallax.ts`).
- **Does:** turns the approved model photo into a free 6-second "3D photo" loop ([0034](../decisions/0034-parallax-3d-photo.md)):
  1. The depth model marks what is near and what is far.
  2. The model, and anything as near, becomes a still foreground. The background behind it is filled in from its surroundings.
  3. The worker computes each frame itself, moving only the background, more the farther away it is, on a small loop that ends where it starts. The whole frame is zoomed in 5%, always by the same amount, so the face is identical in every frame. Lookups are bilinear, so movement is in fractions of a pixel and looks smooth. ffmpeg only encodes the frames.
  4. The output is an MP4 (full size) and a 480 px GIF whose colours come from the whole frame, with ordered dithering so skin stays smooth.
- **Fidelity:** the model's pixels never move, so no new quality check is needed.
- **Fails:** never changes the job. The step is marked skipped with the reason, and the button comes back to try again.

## 4. video_1

- **Uses:** OpenAI or Claude for the prompt (`video_segment_1`), then KIE Veo 3.1 Lite.
- **Does:** an 8-second 9:16 clip at 720p that starts from the approved photo. Polls every 60 s; copies the clip into R2.

## 5. extend

- **Uses:** OpenAI or Claude for the continuation (`video_extension`), then KIE `veo/extend`.
- **Does:** continues the first clip for another 8 seconds. With Veo 3.1, KIE returns the **whole 16-second video** (the first clip again, then the new part), not just the new 8 seconds ([0006](../decisions/0006-kie-extend-returns-8s.md)).

## 6. merge

- **Uses:** **ffmpeg** on the worker ([0007](../decisions/0007-ffmpeg-on-worker.md)).
- **Does:**
  - measures the extend clip. If it is 14 s or longer it is already the whole video and is used on its own; if it is only the new 8 s, it is joined after the first clip;
  - re-encodes to one format (H.264, quality CRF 18, `yuv420p`, `faststart` so it plays while downloading), scaled to the first clip's size and frame rate;
  - lays **one music track** across the whole 16 seconds, looping it if short and fading out over the last second ([0008](../decisions/0008-single-music-track.md)). The track is picked from the library in R2 by a hash of the job id, so a retry picks the same one ([0026](../decisions/0026-music-library-in-storage.md));
  - with no music (or `--keep-veo-audio`), keeps Veo's own sound (with a half-second crossfade if two clips are joined);
  - fails if the result is not between 14 and 20 seconds;
  - makes a thumbnail.

## 7. video_qa

- **Uses:** ffmpeg to take still frames at 2, 6, 10 and 14 s, then the same judge as image_qa for each frame.
- **Does:** passes when every frame has colour ≥ 7 and the lowest frame score is ≥ 70 ([0009](../decisions/0009-video-fidelity-check.md)).
- **Fails:** remakes the video once; then review.

## 8. captions

- **Uses:** OpenAI or Claude; prompt `captions`.
- **Does:** five captions. **Code** adds the AI label ([0013](../decisions/0013-ai-label-by-code.md)): `#AIgenerated` on all five, plus "Visual created with AI." on Facebook and LinkedIn, and trims any caption over 2,200 characters. Photo jobs get captions too ([0014](../decisions/0014-photo-jobs-get-captions.md)).

## 9. deliver

- **Does, in order:**
  1. **settles** the credits (the hold becomes final);
  2. marks the job `delivered` and sends the owner an email (Resend);
  3. if the job asked for Telegram, uploads the final files and the captions to that chat.
- Telegram is best effort: if it fails, the admin is alerted, but the job stays delivered. The step's output records `telegram: not_requested | sent | failed`.
