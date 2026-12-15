# SuitFinders Motion Studio: Standalone Platform Spec

Nov 25, 2026 · @kasikila

## Overview

Motion Studio becomes its own web platform: a store uploads one suit photo and gets back a fidelity-checked model photo, a 16-second vertical video and captions for five platforms, with no n8n in the stack.

Today the pipeline runs as the V6 n8n workflow, operated by one person. That is enough for a pilot, but not for paying customers: every client shares one workflow, delivery goes to a single Telegram chat, and there is no ledger, no per-job cost and no way to resume a job that died halfway.

**Who it is for.** Suit stores, tailors and importers in Zambia that need regular social content but cannot afford photo and video shoots. Their content also supports SuitFinders, which connects buyers to those same stores.

**Why build it standalone**

- n8n's [licence FAQ](https://docs.n8n.io/n8n-community-license/community-license/license-faq) allows using it behind the scenes in your own product, but community answers disagree on hosting many clients' automations and credentials on one instance. A standalone system removes the question.
- Multi-tenancy, credits, cost tracking and resumable jobs are natural in a database-backed app and awkward on a workflow canvas.
- Providers (KIE, OpenAI, Google) sit behind adapters, so one vendor failing or raising prices does not stop the business.

**Positioning.** The suit you see is the suit you get: every output is scored against the store's original photo and regenerated when it drifts.

## Goals and non-goals

The MVP succeeds if a store can pay, submit a photo and receive a passing video with no manual work from the admin.

**Goals**

- A paid job runs end to end without intervention in most cases, and a failed job refunds its credits automatically.
- Every output passes the suit fidelity check (80/100 and colour 7/10 or better) or waits in a review queue before delivery.
- Every job records its provider cost, so margin per job is known.
- A restart or a provider outage never loses a job or pays for the same generation twice.
- Stores can pay with mobile money.
- One person can operate the platform.

**Non-goals for the MVP**

- A video editor or timeline interface.
- Automatic posting to social platforms (planned for a later phase).
- Team roles beyond one owner per brand, plus platform admins.
- Custom model training.
- Native mobile apps. The portal is a mobile-friendly website.
- Captions in Bemba and Nyanja. English comes first.

## Users and journeys

Three kinds of people touch the platform: the store owner who buys and receives content, the admin who keeps jobs healthy, and the shoppers who later see the posts.

| Person | Wants | Touches |
| --- | --- | --- |
| Store owner | Ready-to-post suit content without a shoot | Portal: brand kit, new job, credits, downloads |
| Platform admin | Healthy jobs and a positive margin | Admin panel: review queue, job inspector, cost report |
| Shopper | A trustworthy view of the suit | Posts made from downloads. Never touches the platform |

**Store owner journey**

1. Signs up with email and completes the brand kit: name, logo, colours, locations and WhatsApp number.
2. Buys credits with mobile money.
3. Starts a job: uploads the suit photo, picks suit type, men or women, photo or video, and a scene.
4. Watches live status and gets an email when the result is ready.
5. Reviews the result, downloads it, copies the captions and posts.

**Admin journey**

1. Opens the review queue of jobs flagged by the fidelity check or by a failure.
2. Compares the original with the output, then approves, regenerates, or rejects and refunds.
3. Checks the daily cost and credit reports.

## Product requirements

The MVP is eleven requirements across the portal and the admin panel. Everything marked Later waits until stores are paying.

| Area | Requirement | Phase |
| --- | --- | --- |
| Portal | Email sign-up, login and password reset | MVP |
| Portal | Brand kit: name, logo, colours, locations, WhatsApp number, default audience | MVP |
| Portal | New job: upload photo, suit type, men or women, photo or video, optional direct image to video | MVP |
| Portal | Live job status by step, with an estimated wait | MVP |
| Portal | Results page: preview, download, captions per platform with a copy button, AI label on the output | MVP |
| Portal | Credits: balance, history, top-up by mobile money | MVP |
| Portal | Email when a job is ready or has failed, and a WhatsApp share link | MVP |
| Portal | Scene presets and model options: skin tone, age band, build | Later |
| Portal | Three hook variants and still frames per video | Later |
| Portal | Bemba and Nyanja captions | Later |
| Portal | Approve, then auto-post to Facebook, Instagram, TikTok and LinkedIn | Later |
| Portal | Post performance feedback | Later |
| Admin | Review queue: flagged or failed jobs next to the original photo | MVP |
| Admin | Job inspector: steps, provider task IDs, costs, QA verdicts, replay from a step | MVP |
| Admin | Cost and credit reports: daily cost, margin per job, credits owed | MVP |
| Admin | Brand management: suspend a brand, adjust credits | MVP |
| Admin | Prompt manager: versioned prompts, activate and roll back | Later |

## System architecture

Two programs share one database: the portal takes requests and shows results, and the worker does the slow generation work. Splitting them keeps long video jobs off short-lived serverless functions, and either program can restart without affecting the other.

*Diagram: The portal and the worker meet only in the database (platform architecture · 9 components)*

A store uploads a photo in the portal, and the portal writes a job to Postgres. The worker picks the job up from the queue, calls KIE and OpenAI, stores the files and writes each result back. The portal only reads Postgres to show progress. Payments arrive at the portal as webhooks, and the worker alone sends notifications.

## Job pipeline

A job moves through nine steps, and each step saves its provider task ID so a restart resumes where it stopped instead of paying again.

*Diagram: Every job clears the fidelity gate before any video is made (job pipeline · 9 steps, 1 gate)*

A result that fails the gate goes back to the image step with the judge's corrections, up to twice. A result that still fails goes to the review queue, and only passing or approved results move on to video.

| Step | What happens | Provider | Limits |
| --- | --- | --- | --- |
| Queued | Credits are held and the job joins the queue | Postgres | None |
| Analyze | Extract suit attributes: colour, lapel, buttons, fabric, pattern, fit | OpenAI | 2 retries |
| Image | Build the prompt and generate the model photo from the original | KIE | Poll every 30 seconds, up to 20 polls per attempt |
| Fidelity check | Score the image against the original and retry with corrections | OpenAI | 2 retries, 3 images at most |
| Video 1 | Veo clip for seconds 0 to 8 from the final image | KIE | Poll every minute, up to 20 polls |
| Extend | Veo extension for seconds 8 to 16, continuing clip 1 | KIE | Same as Video 1 |
| Merge | Join the two clips | ffmpeg on the worker | 5 minute timeout |
| Captions | Five platform captions as JSON | OpenAI | 2 retries |
| Ready | Files stored, email sent, credits settled | Portal and worker | None |

## Data model

Ten tables hold everything. A brand owns jobs, a job owns steps and assets, and the credit ledger is append-only so a balance can always be rebuilt from history.

| Table | Key fields | Notes |
| --- | --- | --- |
| User | id, email, role (owner or admin), brandId | Managed by Better Auth |
| Brand | id, name, logoUrl, colours, locations, whatsapp, defaultAudience | The tenant. Every query is scoped by brandId |
| Job | id, brandId, type (photo or video), audience, suitType, options, status, creditsHeld, costUsd, needsReview, failureReason, startedAt, finishedAt | One row per customer request |
| JobStep | id, jobId, kind, attempt, status, provider, providerTaskId, costUsd, startedAt, finishedAt | One row per step attempt. The provider task ID lets a restarted worker resume polling instead of paying again |
| Asset | id, brandId, jobId, kind (source photo, generated image, clip, final video, thumbnail), url, mime, bytes | Files live in private storage. Only references are stored |
| QAResult | id, jobStepId, verified, score, colour, pass, mismatches, correction | One per fidelity check |
| Caption | id, jobId, platform, text | Five rows per video job |
| CreditLedger | id, brandId, delta, reason (purchase, hold, refund, adjustment), jobId, paymentId, balanceAfter | Append-only. Never edited or deleted |
| Payment | id, brandId, provider, providerRef, amount, currency, credits, status | providerRef is unique, so a webhook sent twice credits once |
| PromptVersion | id, key, version, body, active | Every job records the versions it used |

**Rules**

- Job status and step status are enums. A job has exactly one current status.
- Provider task IDs are unique per step attempt, which makes every step safe to retry.
- Raw provider requests and responses are stored on JobStep for debugging and expire after a set retention period.

## AI providers and prompts

Pipeline code never calls a vendor directly. It calls four small interfaces, and one adapter per vendor implements them, so replacing KIE or OpenAI means writing one new file.

```ts
interface ImageGenerator { generate(i: { prompt: string; referenceUrl: string; aspect: '9:16' }): Promise<TaskRef> }
interface VideoGenerator { start(i: { prompt: string; imageUrl: string }): Promise<TaskRef>; extend(taskId: string, prompt: string): Promise<TaskRef> }
interface VisionJudge   { compare(referenceUrl: string, generatedUrl: string): Promise<RawVerdict> }
interface TextGenerator { complete(system: string, user: string): Promise<string> }
// every long task is polled with: poll(task: TaskRef): Promise<TaskStatus>
```

| Adapter | Implements | Used for |
| --- | --- | --- |
| KIE | ImageGenerator, VideoGenerator | Model photo (image to image), Veo clip, Veo extension |
| OpenAI | VisionJudge, TextGenerator | Suit analysis, fidelity check, prompt writing, captions |
| ffmpeg (local) | Merger | Joining the two clips on the worker, which removes the fal.ai dependency |

**Prompts**

The five system prompts from V6 move into the database as versioned templates, plus one new one.

| Prompt | Purpose |
| --- | --- |
| Suit analysis (new) | Extract colour, lapel, buttons, pockets, fabric, pattern and fit as structured data, instead of the generic "describe this image" |
| Image prompt | Write the candid photo prompt for a person wearing the exact suit |
| Video segment 1 | Seconds 0 to 8, walking, no speech, no text |
| Video extension | Seconds 8 to 16, continuing the same person, suit, place and camera |
| Fidelity judge | Compare the original with the generated image |
| Captions | Five platform captions as JSON |

**Rules**

- Code fills template variables (brand, audience, scene). Requests are built with a JSON serializer, never by joining strings, so a quote or newline in a prompt cannot break a request.
- Each job stores the prompt versions it used, so any result can be reproduced and any prompt change can be rolled back.
- Audience, skin tone, age band and scene become options on the job instead of being fixed in the prompt.

## Suit fidelity QA

Every generated image is compared with the store's original photo, scored from 0 to 100, and regenerated up to two times if it drifts. This check is the product's main promise, so a result that fails it never reaches the customer without a human look.

A vision model rates six aspects from 0 to 10. The platform computes the score in code, so the model cannot inflate it.

| Aspect | What it checks | Weight |
| --- | --- | --- |
| Colour | Shade and tone of the suit | 30% |
| Pattern and texture | Solid, stripe, check, weave, sheen | 20% |
| Lapel | Notch, peak or shawl, and width | 15% |
| Buttons and pockets | Button count, single or double breasted, pocket style, vents | 15% |
| Fit and length | Jacket length, trouser cut, proportions | 10% |
| Visual defects | Distorted hands or face, added text or logos, extra people | 10% |

**Rules**

1. A result passes at 80/100 or higher, and only if colour is 7/10 or higher. A wrong shade fails even when the rest is perfect.
2. A failed check regenerates the image with the judge's mismatches and correction added to the original prompt. At most 2 retries, so 3 images per job.
3. If every attempt fails, the best-scoring attempt is kept and the job goes to the review queue.
4. If the judge itself is unavailable, the result is marked unverified and also goes to the review queue.
5. Flagged results are held for review by default. An admin setting can switch on auto-delivery with a warning for trusted brands.

**Calibration.** Before launch, build a test set of about 30 suits with a human verdict on each generated image. Tune the pass mark and weights until the judge agrees with the human on nearly all of them. Re-run the set whenever a prompt or the judge model changes.

## Credits, billing and payments

Stores buy prepaid credits with mobile money and spend them per job. Prepaid credits suit mobile money better than card-style subscriptions, which need automatic renewal.

**Credit rules**

- A photo job costs one set number of credits and a video job costs more. The exact numbers are set after the pilot, from measured cost.
- Credits are held when a job starts, settled when it is delivered, and refunded in full when it fails or an admin rejects it.
- Every change is a row in the append-only credit ledger. A job cannot start if the balance is too low.
- Credits do not expire in the MVP. Expiry is a later decision.

**Payments**

[Flutterwave holds a Bank of Zambia payment licence](https://thepaypers.com/payments/news/flutterwave-gains-payment-system-licence-from-the-bank-of-zambia) and supports [mobile money collections in Zambia](https://developer.flutterwave.com/docs/zambia-mobile-money). Zoyk is a second option. The choice is open (see Risks and open decisions).

1. The store picks a credit pack. The portal creates a Payment row with a unique reference and starts a mobile money charge.
2. The store approves the payment on their phone.
3. The gateway calls the payment webhook. The portal checks the webhook signature, then confirms the transaction with the gateway.
4. The portal credits the ledger once. A repeat webhook for the same reference does nothing.
5. The store gets a receipt by email.

For the pilot, an admin can add credits by hand after a cash or bank transfer. That needs no payment code and starts revenue sooner.

## Security, privacy and compliance

The two rules that matter most are that one store can never see another's data, and that no secret ever appears in code or in an exported file. V4 broke the second rule: its keys were stored inline, so they must be rotated.

**Security**

- **Tenant isolation:** every database query is scoped by brandId through one shared data-access layer, with tests that try to read another brand's job and must fail.
- **Secrets:** API keys live in environment variables or a secret manager, are never logged, and are rotated on a schedule.
- **Files:** uploads and outputs sit in private storage and are served through short-lived signed links. Uploads are checked for type and size.
- **Webhooks:** payment webhooks are verified by signature and then confirmed with the gateway before credits move.
- **Abuse limits:** rate limits on sign-up, upload and job creation, plus a per-brand daily job cap.
- **Audit log:** admin actions such as credit adjustments, approvals and refunds are recorded with who and when.

**Privacy and retention**

- Source photos and outputs are kept for a set period, then deleted. The period is set per plan.
- Check the obligations that apply to stored customer data under Zambian data protection law. This needs a lawyer's review before launch.

**AI disclosure and terms**

- Every output carries an "AI-generated" label in the portal and in the captions, and the terms tell stores to keep it when they post. Major platforms expect realistic AI content to be labelled.
- The model in each image is synthetic and not a real person. The terms must say stores may not present it as a real customer.
- Stores confirm they own the rights to the photos they upload.
- Before selling, read the commercial-use terms of every provider in the chain (KIE, OpenAI, Google) and keep a copy.

## Reliability and operations

A job must survive a restart, a slow provider and a vendor outage without losing a customer's credits. The design below makes each of those a normal event instead of an incident.

**Reliability**

- **Durable queue:** jobs wait in a Postgres-backed queue (pg-boss). A worker that dies leaves the job to be picked up again.
- **Idempotent steps:** each step checks for an existing provider task ID before it submits, so a retry resumes polling instead of paying twice.
- **Capped polling:** V6 allows 20 polls per attempt, every 30 seconds for images and every minute for video. The platform keeps those limits as per-step settings and fails the step when they run out.
- **Retries with backoff** for provider errors, and a clear split between errors worth retrying (timeouts, 5xx) and errors that are not (invalid input).
- **Concurrency limits** per provider, so a burst of jobs queues instead of failing on rate limits.
- **Dead jobs:** a step that runs out of retries fails the job, refunds the held credits and alerts the admin.

**Operations**

| Area | Plan |
| --- | --- |
| Hosting | Portal on Vercel. Worker as a container or small server with ffmpeg installed |
| Database | Neon Postgres with point-in-time recovery, separate dev and production |
| Monitoring | Structured logs per job, error tracking, an uptime check on the portal and a heartbeat from the worker |
| Alerts | Telegram and email to the admin for failed jobs, a stalled queue and low provider balance |
| Reports | Daily cost, jobs, pass rate and credits owed |
| Recovery | The job inspector can replay a job from any step |

**Initial service targets.** About 95% of video jobs finish within 20 minutes, and about 90% pass the fidelity check within three attempts. These are guesses. Set the real targets after the pilot, when the measured numbers exist.

## Cost model and pricing

The two Veo clips are the only cost known today, at roughly $0.30 to $0.80 per video. Everything else is measured during the pilot, then prices are set from real numbers.

| Cost item | Per job | Basis |
| --- | --- | --- |
| Veo clips (2 x 8 seconds) | About $0.30 to $0.80 | Published Fast rates of [$0.40 per 8-second clip on Kie.ai](https://kie.ai/hi/v3-api-pricing) and [$0.15 per video in one Veo 3.1 Fast guide](https://www.mindstudio.ai/blog/veo-3-1-vs-veo-3-1-fast-vs-veo-3-1-light-comparison). Approximate, confirm on KIE's current price page |
| Model photo | Measure | One to three images, depending on retries |
| Fidelity checks | Measure | One to three vision calls, each with two images |
| Analysis, prompts, captions | Measure | Small text calls |
| Merge | Close to zero | ffmpeg on the worker. The server cost is shared across jobs |
| Storage and email | Measure | Per gigabyte stored and per email sent |

The worst case is three generated images plus three checks, so measure worst-case and average cost separately across the first 20 test jobs.

**Pricing hypotheses.** These are starting points to test with pilot stores, not final prices.

| Offer | What it is | Hypothesis |
| --- | --- | --- |
| Pilot | First video free for 5 stores | The sales demo, made from the store's own suit photo |
| Credit packs | Prepaid credits, larger packs cheaper per credit | Price a video at roughly 8 to 10 times its measured cost. A video costing $1 all in sells for $8 to $12 |
| Monthly pack (later) | A fixed number of videos and photos each month | Same margin per job as credit packs |
| Reviewed delivery | An admin checks every result before delivery | A premium on top of the pack price |

Before fixing any price, ask each pilot store what they pay today for a photographer or videographer, and what they would pay for this.

## Delivery roadmap

Demand work runs first and the build follows in parallel, with three gates that decide whether to keep going. The platform is a roughly 12-week plan, to be re-estimated after Gate 1.

*Diagram: Build only after the pilot shows stores will pay (delivery roadmap · 2 workstreams, 3 gates)*

Work after a numbered gate starts only if that gate's criterion is met. Gate 2 matters most: if fewer than three pilot stores will pay, change the offer before building the portal.

## Risks and open decisions

The biggest risk is that stores will not pay enough for the platform to cover its cost, which is why the roadmap tests payment before building the portal.

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Stores will not pay at the needed price | No business | Pilot with 5 stores first and ask about willingness to pay before building |
| Generated suit differs from the real one | Returns and lost trust | Fidelity check, review queue, and a test set to tune it |
| Platforms penalise or remove AI content | Lost reach | AI label on every output and in the terms |
| Provider price or terms change | Margin loss | Adapter layer, measured cost per job, and a second provider ready for each role |
| Veo output or availability changes | Pipeline breaks | Pin model names, and run the 20-suit test set after any change |
| Cost spikes from retries | Margin loss | Retry cap, per-brand daily cap and cost alerts |
| Payment gateway problems | Delayed revenue | Manual credit top-up works without the gateway |
| One operator | Slow response to failures | Alerts, auto-refund, and a job inspector with replay |

**Open decisions**

- Queue: pg-boss in Postgres, or a managed service such as Inngest or Trigger.dev.
- Payment gateway: Flutterwave or Zoyk.
- Worker hosting: container platform or a small server.
- Whether flagged results are held for review for every brand, or only for new brands.
- Credit prices, pack sizes and whether credits expire.
- Retention period for source photos and outputs.
- A product name and domain for the platform.

## Appendix: V6 workflow to platform mapping

Nothing in V6 is thrown away. Each part of the workflow has a home in the platform, and V6 stays the working reference while the platform is built.

| V6 workflow part | Platform component |
| --- | --- |
| Creative Form | New-job page in the portal. Form fields become Job options |
| imgbb upload | Private storage (Cloudinary or S3) and an Asset row |
| Analyze image (generic description) | Suit analysis step that returns structured attributes |
| Generate Image Prompt agent | Image prompt template with a TextGenerator call |
| Image generation and polling | ImageGenerator adapter for KIE, with capped polling |
| Fidelity check nodes (build request, check, parse, gate, retry, final image) | QA module, retry policy and the QAResult table |
| Photo or video switch | Job type |
| Veo prompt, Veo generate and polling | Video segment 1 template and VideoGenerator.start |
| Video extension agent and extend call | Extension template and VideoGenerator.extend |
| Merge Video Clips (fal.ai) | ffmpeg merger on the worker |
| Caption Manager | Captions step with schema validation and the Caption table |
| Upload file to Drive | Private storage with signed download links |
| Update Database (Google Sheets) | Job, JobStep and Asset tables, plus cost reports |
| Telegram notification | Email to the store, Telegram to the admin only |
| Error emails and Poll Limit nodes | Retry policy, per-step polling settings, alerts and auto-refund |

**Sources**

Pages below were found in search results on 2026-11-25. Provider prices were not confirmed on each provider's live price page.

- [n8n licence FAQ](https://docs.n8n.io/n8n-community-license/community-license/license-faq)
- [Flutterwave payment licence in Zambia](https://thepaypers.com/payments/news/flutterwave-gains-payment-system-licence-from-the-bank-of-zambia)
- [Flutterwave Zambia mobile money](https://developer.flutterwave.com/docs/zambia-mobile-money)
- [Kie.ai Veo 3 pricing](https://kie.ai/hi/v3-api-pricing)
- [Veo 3.1 tier pricing guide](https://www.mindstudio.ai/blog/veo-3-1-vs-veo-3-1-fast-vs-veo-3-1-light-comparison)
