# 04 · Build plan

**The worker comes first.** It runs as a command-line tool and replaces n8n for the admin's own jobs from about week 3. The admin panel follows. The store portal is built only after pilot stores show they will pay.

```mermaid
gantt
  title Suit Motion Studio: about 12 weeks
  dateFormat  YYYY-MM-DD
  axisFormat  W%W
  section Build
  Phase 0 Foundations        :p0, 2027-01-04, 1w
  Phase 1 Pipeline engine    :p1, after p0, 2w
  Phase 2 Calibration + cost :p2, after p1, 1w
  Phase 3 Admin panel        :p3, after p2, 2w
  Phase 4 Store portal       :p4, after g2, 3w
  Phase 5 Payments + harden  :p5, after p4, 3w
  section Demand
  Pilot outreach (5 stores)  :d1, 2027-01-04, 4w
  Pilot delivery             :d2, after p2, 3w
  section Gates
  Gate 1 quality + cost      :milestone, g1, after p2, 0d
  Gate 2 stores will pay     :milestone, g2, after p3, 0d
  Gate 3 launch              :milestone, g3, after p5, 0d
```

Dates are placeholders. Re-plan after Gate 1.

---

## Phase 0 · Foundations (week 1): done 2026-12-15

- [x] Monorepo: pnpm workspaces, Turborepo, TypeScript, ESLint, Prettier, Vitest ([0020](decisions/0020-monorepo-tooling.md))
- [x] `packages/config`: zod env parsing, `FAKE_PROVIDERS` flag ([0018](decisions/0018-config-single-env-reader.md))
- [x] `packages/db`: Drizzle schema for every table in [03-data-model.md](03-data-model.md), first migrations, `forBrand()` / `asAdmin()` data access ([0017](decisions/0017-tenant-isolation.md))
- [x] Ledger functions (`hold`, `settle`, `refund`, `adjust`) with the brand lock, plus a test that starts 20 jobs at once and never goes below zero ([0011](decisions/0011-credit-ledger-locking.md))
- [x] Tenant isolation tests
- [x] Tests on a real throwaway Postgres ([0019](decisions/0019-embedded-postgres-for-tests.md))
- [x] CI: lint, format check, typecheck, test on every push (`.github/workflows/ci.yml`)
- [x] Neon project (Postgres 18.7, Frankfurt), `dev` and `staging` branches created, `dev` migrated and checked with `pnpm db:check` ([0022](decisions/0022-neon-websocket-transport.md))
- [x] R2 bucket `sms-dev` (location hint Western Europe, public access off) and token `sms-dev-worker` (Object Read & Write, `sms-dev` only). Write, read and delete checked; writes to other buckets are refused
- [ ] Sentry project: skipped for now, moved to Phase 3, when the code that sends errors to Sentry is added
- [x] Repo pushed to GitHub (`kaskila/Suit_Motion_Studio`); first CI run passed

**Done when:** `pnpm test` passes in CI, migrations run on Neon, and the ledger race test is green.
Status: **done.** 25 tests pass in CI, and migrations are applied on Neon `dev`.

## Phase 1 · Pipeline engine (weeks 2–3)

- [x] `packages/providers`: KIE (image, Veo start, Veo extend, poll), OpenAI (vision judge, text), R2 file store, Resend, Telegram. Fake versions of each ([0024](decisions/0024-provider-adapters.md))
- [ ] Record two or three real KIE and OpenAI responses as fixtures, and test the adapters' parsing against them (parsing is tested against fixtures built from the V5 shapes; real recordings come in slice 3)
- [x] `packages/pipeline`: step runner, submit protocol (`submitting` → `waiting`), resume rules, retry and backoff policy ([0023](decisions/0023-step-runner.md))
- [x] Steps: `analyze`, `image`, `image_qa` (with retries and corrections), `video_1`, `extend`, `merge`, `video_qa`, `captions`, `deliver`
- [x] ffmpeg helpers: join, audio track, frames, thumbnail. Docker image for the worker with ffmpeg included ([0007](decisions/0007-ffmpeg-on-worker.md), [0025](decisions/0025-worker-queue-cli.md))
- [x] Worker process on pg-boss: one `advance-job` queue, sweeper every minute, works over the WebSocket transport ([0025](decisions/0025-worker-queue-cli.md))
- [x] Copy every provider output to R2 straight away (before the step is marked succeeded)
- [x] Seed `PromptVersion` from the V5 prompts plus the new `suit_analysis` and `image_judge` prompts (`packages/prompts`, `seedPrompts`)
- [x] Music library code: tracks in R2 under `library/music/`, picked by suit type, `pnpm job music add` ([0026](decisions/0026-music-library-in-storage.md))
- [ ] Music tracks: buy 6–10 licensed instrumental tracks and add them (O10)
- [ ] KIE callback route (`apps/web/app/api/webhooks/kie/[token]`): the handler (`handleKieCallback`) is built and tested; the route lands with the first web app deploy. Until then jobs rely on polling
- [x] CLI: `pnpm job run --photo ./suit.jpg --type video [--direct]`, `watch`, `status`, `approve`, `reject`, `replay --from <step>` ([0025](decisions/0025-worker-queue-cli.md))
- [ ] Crash test: kill the worker during each step and confirm the job resumes without a second paid submission

**Done when:** one CLI command turns a suit photo into a passing photo, a 16 s video and captions in R2, with cost recorded per step. Killing the worker mid-job never causes a duplicate KIE task.

Progress, by slice:
1. **Slice 1, done:** providers, prompts, the pipeline engine and all nine steps, tested end to end with fake providers (31 pipeline tests, including the crash and race tests).
2. **Slice 2, done:** real ffmpeg and the worker's Docker image, the worker process on pg-boss, the CLI with review commands, and the music library code. A fake-provider video job runs end to end on Neon `dev` through the real queue. 106 tests in total. The KIE callback route waits for the web app.
3. **Slice 3, in progress:** real runs. Done so far (2026-12-16): OpenAI or Claude as a choice ([0027](decisions/0027-openai-or-claude.md)); optional Telegram delivery ([0028](decisions/0028-optional-telegram-delivery.md)); the move to Veo 3.1 Lite ([0029](decisions/0029-veo-3-1-lite.md)); a real photo job (delivered, $0.15) and a real video job (delivered, $0.64, 66 KIE credits) with Claude. The video run showed Veo 3.1's extend returns the whole 16 s video, and merge was fixed ([0006](decisions/0006-kie-extend-returns-8s.md)). Left: recorded fixtures and the crash test against the real worker. Added 2026-12-17: a free 3D-photo loop on photo jobs ([0034](decisions/0034-parallax-3d-photo.md)); on request after delivery since 2026-12-18, with a clearer face ([0036](decisions/0036-3d-photo-on-request.md)).

## Phase 2 · Calibration and cost (week 4)

- [ ] Collect 30 suit photos across colours, patterns and suit types, men and women
- [ ] Run each one, and mark every image and video pass or fail by hand
- [ ] `pnpm qa:calibrate`: agreement report, then tune thresholds and weights
- [ ] Cost report from `JobStep.costUsdMicros`: average and worst case for photo and video jobs
- [ ] Start making pilot videos for the 5 stores with the CLI

### Gate 1 · Quality and cost
Continue only if:
- the judge agrees with the human on ≥ 28 of 30 suits
- ≥ 85% of videos pass within the retry limits
- the average all-in cost of a video job is known and ≤ $2

If not: fix prompts and the judge before building any UI.

## Phase 3 · Admin panel (weeks 5–6)

Started 2026-12-16, ahead of Gate 1 at the owner's choice ([0030](decisions/0030-ui-before-calibration.md)). Built and checked locally. Uploads go straight to R2 ([0032](decisions/0032-direct-uploads-to-r2.md)); deployment is set up and documented in [05-deployment.md](05-deployment.md) ([0033](decisions/0033-hosting-vercel-and-railway.md)).

- [x] Web app skeleton: Next.js 16, Better Auth, admin role ([0031](decisions/0031-web-app.md))
- [x] Review queue: source photo next to outputs and QA scores, with approve / run again from a step / reject-and-refund
- [x] Job inspector: steps, attempts, provider task IDs, costs, QA scores, replay from a step (raw requests and responses not shown yet)
- [x] Brands: create a brand for a pilot store (with an owner account), grant or correct credits, suspend, daily cap, auto-deliver
- [x] New job form for the admin, run on a store's behalf (the same form the portal uses)
- [ ] Reports: daily jobs, pass rate, cost, credits owed (dashboard counts for 24 h and 7 days done; daily report to do)
- [ ] Alerts: failed job, stalled queue (no step finished in 30 min), low KIE balance
- [x] Audit log on every admin action
- [ ] Deploy: web on Vercel, worker on Railway, production Neon and R2. Config and guide done ([05-deployment.md](05-deployment.md)); the owner creates the accounts and runs the first deploy
- [ ] Sentry: create projects for the worker and the web app, add the Sentry SDK, and set `SENTRY_DSN` in the hosting dashboards (skipped in Phase 0)

**Done when:** the admin runs all pilot jobs from the panel, and n8n is switched off.

### Gate 2 · Stores will pay
Continue only if at least 3 of the 5 pilot stores agree to pay, at a price that gives about 8 to 10 times the measured cost. If fewer do, change the offer before building the portal.

## Phase 4 · Store portal (weeks 7–9)

- [x] Sign-up (creates the store), login, password reset. Email verification waits for Resend
- [x] Brand kit: name, colours, locations, WhatsApp, default audience (logo upload to do)
- [x] New job: upload, suit type, audience, photo or video, direct image, scene (default only for now)
- [x] Live status by step (refreshes every 5 s). Estimated wait to do
- [x] Results: preview, open, captions with copy buttons, AI label. WhatsApp share link to do
- [x] Credits: balance and history. Top-ups are added by the admin until Phase 5
- [ ] Emails: job ready, job failed (with refund), receipt
- [ ] Rate limits and the daily job cap

**Done when:** a pilot store signs up and runs a job on its own, and the admin does nothing unless the job is flagged.

## Phase 5 · Payments and hardening (weeks 10–12)

- [ ] Flutterwave mobile money: credit packs, charge, webhook with signature check and gateway confirmation, receipt
- [ ] Retention job: delete old files from R2 and clear raw provider data
- [ ] Nightly ledger check
- [ ] Load test: 20 jobs at once, checking provider concurrency limits and queue behaviour
- [ ] Terms of service: AI label, synthetic models, upload rights. Legal review of data protection
- [ ] Read and save the commercial terms of KIE, OpenAI and Google Veo
- [ ] Runbook: what to do when KIE is down, OpenAI is down, the queue stalls, or a payment is disputed

### Gate 3 · Launch
- Legal review done
- Payment tested end to end with real money
- No open critical bugs
- 2 weeks of pilot jobs with ≥ 95% delivered without manual fixes

## Later (after launch)

Scene presets and model options, three hook variants per video, Bemba and Nyanja captions, auto-posting, post performance feedback, a prompt manager UI, monthly packs.
