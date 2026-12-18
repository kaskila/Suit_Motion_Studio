# 0036 · The 3D photo on request, and a clearer face

- **Status:** Implemented
- **Date:** 2026-12-18
- **Phase:** 1 (pipeline), 3–4 (pages)
- **Changes:** [0034](0034-parallax-3d-photo.md)

## Context
After the first production jobs, the owner asked for two changes to the 3D-photo loop:
1. Make it only when the store asks for it, not on every photo job.
2. Fix the face, which looked unclear in the GIF.

### Why the face was unclear
Measured on two real generated photos (768 × 1344):
- **Not the depth cut:** about 97% of the head was fully in the still foreground. Only edge pixels were partly see-through, so the face was not mixing with the moving background.
- **Not the MP4:** the face there was close to the original.
- **The GIF**, for three reasons:
  1. **Size:** it was 320 px wide, so the face was about 60 px across.
  2. **Colours:** its 256-colour palette was built only from the pixels that change between frames (`stats_mode=diff`), which is the moving background. Skin got few tones, and Sierra error-diffusion dithering turned them into speckle.
  3. **Motion:** the slow 1.5% "breath" zoom moved every pixel in every frame, the face included. The face therefore shimmered, and the GIF had to store it again in each frame.

## Decision
### 1. On request, after delivery
- `parallax` leaves the photo flow, which becomes analyze → image → image_qa → captions → deliver.
- Every delivered job, photo or video, shows a **3D photo** card with a **Make a 3D photo** button. It is on the store's job page and on the admin's.
- Pressing it adds one `parallax` step to the delivered job and queues the job. The worker makes the loop (about 30–40 s), and its MP4 and GIF become final at once.
- **The job stays delivered:**
  - no credits are held or charged, because the loop costs nothing to make;
  - no second email or Telegram message is sent;
  - the job's finish time does not change.
- One at a time:
  - a second press while one is waiting or being made adds nothing;
  - once a loop exists, the button goes away;
  - if the loop could not be made (the step is `skipped`), the button comes back.

The owner chose the button after delivery over a tick box on the upload form. The store sees the photo first and asks for a loop only when it likes it, so no worker time is spent on photos nobody wanted moving.

### 2. A clearer face
- The zoom stays fixed at 5% (no "breath"), so the foreground, face included, is identical in every frame.
- The GIF palette is built from the whole frame (`stats_mode=full`).
- The GIF uses ordered (Bayer, scale 5) dithering: a fixed pattern that keeps skin smooth and compresses well.
- The GIF is 480 px wide instead of 320, still at 15 fps.

Tested on the same photo:

| GIF | Size | Face |
| --- | --- | --- |
| 320 px, diff palette, Sierra, breath (before) | 6.6 MB | blocky, speckled, shimmers |
| 320 px, full palette, Sierra, breath | 6.6 MB | right colours, still speckled |
| 400 px, full palette, Sierra, still zoom | 5.4 MB | sharper, light speckle |
| 400 px, full palette, Bayer, still zoom | 4.5 MB | smooth |
| **480 px, full palette, Bayer, still zoom (chosen)** | **6.5 MB** | smooth, sharpest |

On that photo the MP4 also shrank, from 0.93 MB to 0.45 MB, because the still foreground compresses better. Render time did not change (about 25–30 s on the laptop). The second test photo gave a 7.2 MB GIF and a 0.57 MB MP4.

## Why
- **Cost and resting:**
  - Most photo jobs never needed the loop, which used about 40 s of worker CPU and up to 250 MB of memory each.
  - With the loop made on request, a photo job finishes sooner, and the worker goes back to rest sooner ([0035](0035-rest-when-idle.md)).
- **Fidelity is unchanged:** the model's pixels are still never moved or redrawn, so no new quality check is needed.
- **A delivered job is not reopened.** Running the extra beside the job's state machine, instead of moving the job back to `running`, keeps credits, the ledger, review and delivery untouched.

## How it works
- **Database** (`packages/db/src/pipeline.ts`):
  - `EXTRA_STEP_KINDS = ['parallax']`;
  - `requestExtraStep` locks the job row, checks it is delivered, and adds the next attempt unless one is pending or running;
  - `findStaleExtraJobs` finds extras that have not moved for a while;
  - `countUnfinishedJobs` also counts waiting or running extras, so a resting worker does not go to sleep with one waiting.
- **Pipeline:**
  - `advanceJob` on a delivered job runs its waiting extra, or checks the lease of a running one, and nothing else (`advanceExtras`);
  - `requestExtra` checks the job is delivered and has an approved model photo, and refuses a second loop;
  - `sweep` also queues stale extras again, so a lost queue message is recovered;
  - the `parallax` step marks its assets final when the job is already delivered.
- **Jobs in flight at deploy:** a photo job that was on the old `parallax` step goes on to `captions` (`nextKind`). Deliver still picks up a loop made that way, as before.
- **Web:**
  - `threeDState` returns `ready`, `making`, `failed`, `none` or `unavailable`;
  - `askForThreeD` checks the job belongs to the store;
  - `makeStoreThreeD` and `makeAdminThreeD` are the actions; the admin's is written to the audit log as `job.make_3d`;
  - the `ThreeDPhoto` card;
  - while a loop is being made, the page refreshes itself and wakes the worker ([0035](0035-rest-when-idle.md)).
- **Render:** `PARALLAX.breath` removed, `PARALLAX.gif.width` 480, and the GIF filter in `apps/worker/src/parallax.ts`.

## How it was tested
- **Pipeline** (`packages/pipeline/test/pipeline.test.ts`):
  - a photo job is delivered without a loop;
  - a requested loop is made from the approved photo, is final, costs nothing, and sends nothing;
  - a second request adds nothing, and is refused once the loop exists;
  - a skipped loop can be asked for again;
  - video jobs can have one too;
  - requests are refused before delivery and for steps that are not extras;
  - the sweeper recovers a lost request, which also counts as work.
- **Flow and Telegram:**
  - the photo flow no longer includes `parallax`, and the old step still leads to `captions`;
  - a by-hand Telegram resend includes the loop's MP4, not the GIF.
- **Web** (`apps/web/test/jobs.test.ts`): the card's states; another store's job and an unfinished job are refused.
- **Worker:**
  - the resting check counts a waiting loop;
  - the real-ffmpeg loop test still shows the model unchanged between opposite frames.
- **Real photos:** both earlier test photos were rendered with the new code. The outputs are in `out/parallax-prototype/` (git-ignored):
  - `final-*.gif` and `final-*.mp4`: the new code;
  - `face-now-320.gif`: the old GIF;
  - `face-proposed-*`: the samples compared above.

### Checked in production (2026-12-18)
- Deployed as commit `287de6b`.
- On a delivered job, the owner pressed **Make a 3D photo**. The worker, which was resting, woke and made the loop. The loop appeared on the job page with its MP4 and GIF links.

## Revisit when
- Stores ask for the loop on most jobs. Then make it a tick box on upload as well.
- Email clients struggle with a 6.5–7 MB GIF. Then offer a 400 px GIF (about 4.5 MB) for email.
