# 02 · Job pipeline

## Job types

| Type | Steps | Delivers |
| --- | --- | --- |
| `photo` | analyze → image → image QA → captions → deliver | Model photo + 5 captions; a free 3D-photo loop (MP4 and GIF) on request after delivery |
| `video` | analyze → image → image QA → video 1 → extend → merge → video QA → captions → deliver | Model photo + 16 s video + 5 captions |
| `video` with **direct image** | analyze → image QA (store photo already shows a person) → video 1 → extend → merge → video QA → captions → deliver | 16 s video + 5 captions |

With direct image, the store's own photo becomes the first frame. The image QA step then checks only for visual defects, because there is no separate original to compare against. `analyze` still runs, because captions and the video judge need the SuitSpec ([0023](decisions/0023-step-runner.md)).

## State machine

```mermaid
stateDiagram-v2
  [*] --> queued: credits held
  queued --> running
  running --> running: next step
  running --> needs_review: QA failed after retries, or judge unavailable
  needs_review --> running: admin approves or regenerates
  needs_review --> failed: admin rejects (refund)
  running --> failed: step out of retries (refund)
  running --> delivered: all steps passed (credits settled)
  delivered --> [*]
  failed --> [*]
```

Job status: `queued | running | needs_review | delivered | failed | cancelled`.
The current step is held in `Job.currentStep`, so status and step are separate fields.

## Steps

| Step | Does | Provider | Limits |
| --- | --- | --- | --- |
| `analyze` | Pull a structured `SuitSpec` from the source photo: colour, shade, pattern, fabric, lapel style and width, button count, single or double breasted, pockets, vents, fit, trouser cut | OpenAI vision | 2 retries |
| `image` | Build the image prompt from a template + `SuitSpec` + job options (audience, scene). Generate the model photo from the source photo | KIE image-to-image | Callback, polling every 30 s as backup, 20 polls max |
| `image_qa` | Judge the image against the source photo. On fail, go back to `image` with corrections | OpenAI vision | 3 images max per job |
| `parallax` | **Extra, not in any flow:** runs on a delivered job when the store or admin presses "Make a 3D photo" ([0036](decisions/0036-3d-photo-on-request.md)). A 6 s 3D-photo loop of the approved image. Depth model, then only the background moves; the model never does ([0034](decisions/0034-parallax-3d-photo.md)) | Depth Anything V2 Small, frames rendered on the worker, ffmpeg to encode | Never changes the job: if it cannot be made, it is skipped and can be asked for again |
| `video_1` | Veo clip, seconds 0–8, from the approved image | KIE Veo | Callback, polling every 60 s as backup, 20 polls max |
| `extend` | Veo extension, seconds 8–16, from the `video_1` task ID. **With Veo 3.1, KIE returns the whole 16 s video** (clip 1 again plus the new 8 s), so merge uses it alone ([0006](decisions/0006-kie-extend-returns-8s.md)) | KIE Veo extend | Same as `video_1` |
| `merge` | Join the two clips, replace the audio with one music track, produce the final MP4 and a thumbnail | ffmpeg on the worker | 5 min timeout |
| `video_qa` | Take 4 frames from the final video and judge each against the source photo | OpenAI vision + ffmpeg | 1 video retry, then review |
| `captions` | Five platform captions as JSON, checked by zod. Code adds the AI label | OpenAI text | 2 retries |
| `deliver` | Mark assets final, settle credits, email the store, alert admin if flagged | Resend, Telegram | — |

## Steps that call paid providers safely

Each paid step is one `JobStep` row per attempt. The rule: **never submit if a task might already exist.**

```mermaid
sequenceDiagram
  participant W as Worker
  participant DB as Postgres
  participant K as KIE
  participant Web as Web app

  W->>DB: step.status = submitting, callbackToken = random
  W->>K: create task (callbackUrl has the token)
  K-->>W: taskId
  W->>DB: step.status = waiting, providerTaskId = taskId
  W->>DB: schedule poll-step (pg-boss, startAfter 30 s / 60 s)
  K-->>Web: callback (token, taskId)
  Web->>DB: check token matches a waiting step
  Web->>DB: enqueue step-result
  W->>K: poll once to confirm
  W->>R2: copy output into our storage
  W->>DB: step.status = succeeded, Asset rows, next step enqueued
```

### Resume rules after a crash

| Step found in | Worker does |
| --- | --- |
| `pending` | Submit normally |
| `running` (a step that works inside the worker) | Run it again once its lease is over (3 min; 6 for `merge`, 5 for `video_qa`) |
| `submitting` with no task ID | **Do not resubmit.** The provider may have accepted it. Wait 10 minutes for a callback that matches the token, then send the job to `needs_review` with reason `submit_unknown` |
| `waiting` | Resume polling. The limit is time-based (20 poll intervals after the submit), so extra polls from callbacks don't count |
| `succeeded` but assets not copied | Cannot happen: the file is copied to R2 before the step is marked succeeded. A failed copy is tried again 30 s later |

Callbacks and polls can both arrive. Whichever comes first moves the step forward. The second one sees `succeeded` and does nothing.

### Errors

| Kind | Examples | Handling |
| --- | --- | --- |
| Retryable | Timeout, 429, 5xx, KIE "internal error" | Back off 30 s → 2 min → 5 min, within the step's retry limit |
| Not retryable | 4xx validation, content policy block, bad image | Fail the step at once. A content-policy block goes to review |
| Ran out of polls | Provider never finished | Fail the step, refund, alert admin |

**Concurrency:** pg-boss queues per provider (`kie-image`, `kie-video`, `openai`) with a concurrency limit each, so a burst of jobs waits in line instead of hitting rate limits.

## Fidelity QA

### Scoring

The judge returns a 0–10 score per aspect, a list of mismatches and a short correction. **The total is computed in code.**

| Aspect | Weight |
| --- | --- |
| Colour (shade and tone) | 30% |
| Pattern and texture | 20% |
| Lapel | 15% |
| Buttons and pockets | 15% |
| Fit and length | 10% |
| Visual defects (hands, face, text, logos, extra people) | 10% |

`score = Σ(aspect × weight) × 10` (0–100).

### Image QA rules

1. Pass if `score ≥ 80` and `colour ≥ 7`.
2. On fail, regenerate with the judge's mismatches and correction added to the prompt. At most 3 images per job.
3. If all 3 fail, keep the best-scoring one and send the job to `needs_review`.
4. If the judge is down, mark the result `unverified` and send it to `needs_review`.
5. Flagged jobs wait for review, unless the brand has `autoDeliverFlagged = true`. Then they are delivered with a warning.

### Video QA

Veo can change the suit while the person walks, so the final video is checked too.

1. ffmpeg takes frames at 2 s, 6 s, 10 s and 14 s.
2. Each frame is judged against the source photo with the same aspects.
3. The video passes if **every** frame has `colour ≥ 7`, and the **lowest** frame score is ≥ 70. The frames are motion stills, so the bar starts lower than for images. Tune it during calibration.
4. On fail, redo `video_1` and `extend` once with the mismatches added to the video prompt. If it fails again, send it to `needs_review` with both versions attached.

### Calibration

Before launch, build a set of 30 suits under `test/fixtures/suits/`. For each, a human marks every generated image and video pass or fail. `pnpm qa:calibrate` runs the judge over the set and reports how often it agrees with the human. Tune the thresholds and weights until it agrees on at least 28 of 30. Re-run whenever a prompt, the judge model or the Veo model changes.

## Merge and audio

Veo 3.1's extend returns the whole 16 s video, so merge re-encodes it on its own. If an extend ever returns only the new 8 s (shorter than 14 s), the two clips are joined instead ([0006](decisions/0006-kie-extend-returns-8s.md)).

```bash
# 1. join both clips (re-encode so codec differences can't break the result)
ffmpeg -i clip1.mp4 -i clip2.mp4 -filter_complex \
  "[0:v]setpts=PTS-STARTPTS[v0];[1:v]setpts=PTS-STARTPTS[v1];[v0][v1]concat=n=2:v=1:a=0[v]" \
  -map "[v]" -c:v libx264 -crf 18 -preset medium -pix_fmt yuv420p joined.mp4

# 2. lay one music track over the full length, fading out over the last second
ffmpeg -i joined.mp4 -i track.mp3 -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k \
  -af "afade=t=out:st=15:d=1" -shortest final.mp4

# 3. thumbnail
ffmpeg -ss 12 -i final.mp4 -frames:v 1 thumb.jpg
```

- **Audio:** each Veo clip makes its own music, and the two would not match at 8 s. By default, Veo's audio is dropped and one track from the licensed library is used, chosen by suit type and looped if it is shorter than the video. The library is kept in storage under `library/music/`, not in git ([0026](decisions/0026-music-library-in-storage.md)). A job option `keepVeoAudio` keeps Veo's audio with a 0.5 s crossfade, for testing, and the same happens while the library is empty. See [0008](decisions/0008-single-music-track.md).
- **Seam:** the extend prompt asks Veo to continue from the last frame. If a visible jump shows up during calibration, add a 4-frame crossfade (`xfade=duration=0.15`) at 8 s.

## Captions

- Output is checked against a zod schema: exactly 5 entries, one per platform, no empty captions, within length limits.
- Code adds the AI label to every caption (`#AIgenerated`, plus a short line on Facebook and LinkedIn). The prompt is not trusted to do it.
- The input is the `SuitSpec` and the brand kit (name, locations), so captions never invent facts.

## Credits through the pipeline

| Event | Ledger |
| --- | --- |
| Job created | `hold` −N (fails if balance < N) |
| Delivered | `settle`: the hold becomes final. No balance change |
| Failed or rejected | `refund` +N |
| Admin regenerates a delivered job | No charge (counts as a quality fix) |

## Provider spending

See [0039](decisions/0039-provider-balances.md).
- Every LLM call is saved in `llm_usage` with its job, step, provider, model, purpose and cost. The job's total cost already includes it.
- After each paid KIE step, the worker reads KIE's credit balance (at most once every 10 seconds) and saves it in `provider_balance`. Below 100 credits it alerts the admin once.
- A failed balance read or usage record is logged and never fails a job.

## Prompts

Prompts are rows in `PromptVersion` (key + version + body, one active per key). Each job records the versions it used in `Job.promptVersions`. Keys:

`suit_analysis`, `image_prompt`, `image_judge`, `video_segment_1`, `video_extension`, `captions`.

The V5 system prompts are the starting text for `image_prompt`, `video_segment_1`, `video_extension` and `captions`. Fixed values in them (skin tone, age band, audience) become template variables filled from job options.
