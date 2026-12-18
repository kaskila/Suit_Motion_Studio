# Decisions and implementation records

Every decision we make, and every feature we build, gets one record in this folder. A record answers four questions:

1. **What did we decide?**
2. **Why?** Including the options we turned down.
3. **How does it work?** The behaviour in plain terms.
4. **How was it implemented?** Files, key functions, the tests that prove it, and surprises.

Start a new record by copying [_template.md](_template.md). Number records in order and never reuse a number. Don't rewrite history: if a decision changes, write a new record and mark the old one `Superseded by NNNN`. Fill in "How it was implemented" in the same change that ships the code.

**Status values:** `Proposed` (still under discussion) → `Accepted` (agreed, not built) → `Implemented` (built and tested) → `Superseded`.

Open questions that aren't decided yet are listed in [open-questions.md](open-questions.md).

## Index

| # | Record | Status | Phase |
| --- | --- | --- | --- |
| 0001 | [Standalone platform, no n8n](0001-standalone-platform.md) | Accepted | All |
| 0002 | [Two programs, one Postgres](0002-two-programs-one-postgres.md) | Accepted | 1, 3 |
| 0003 | [pg-boss for the queue](0003-pg-boss-queue.md) | **Implemented** | 1 |
| 0004 | [KIE callbacks first, polling as a backup](0004-kie-callbacks-with-polling-backup.md) | Accepted | 1 |
| 0005 | [Never resubmit a step left in `submitting`](0005-never-resubmit-submitting.md) | **Implemented** | 1 |
| 0006 | [What KIE's extend returns, and how merge handles it](0006-kie-extend-returns-8s.md) | **Implemented** (revised after the first Veo 3.1 run) | 1 |
| 0007 | [ffmpeg on the worker instead of fal.ai](0007-ffmpeg-on-worker.md) | **Implemented** | 1 |
| 0008 | [One music track across the full video](0008-single-music-track.md) | **Implemented** (no tracks yet) | 1 |
| 0009 | [The video is checked, not only the image](0009-video-fidelity-check.md) | Accepted | 1–2 |
| 0010 | [QA total computed in code](0010-qa-score-in-code.md) | **Implemented** | 1 |
| 0011 | [Credit ledger: append-only, locked per brand](0011-credit-ledger-locking.md) | **Implemented** | 0 |
| 0012 | [Cloudflare R2 for files](0012-r2-storage.md) | Accepted | 1 |
| 0013 | [The AI label is added by code](0013-ai-label-by-code.md) | **Implemented** | 1 |
| 0014 | [Photo jobs get captions too](0014-photo-jobs-get-captions.md) | **Implemented** | 1 |
| 0015 | [Worker and CLI before any UI](0015-worker-cli-first.md) | **Implemented** | 1–2 |
| 0016 | [Manual credits for the pilot](0016-manual-credits-for-pilot.md) | Accepted | 3, 5 |
| 0017 | [Tenant isolation through `forBrand` and `asAdmin`](0017-tenant-isolation.md) | **Implemented** | 0 |
| 0018 | [Only `@sms/config` reads environment variables](0018-config-single-env-reader.md) | **Implemented** | 0 |
| 0019 | [Tests run on a real, throwaway Postgres](0019-embedded-postgres-for-tests.md) | **Implemented** | 0 |
| 0020 | [Monorepo tooling](0020-monorepo-tooling.md) | **Implemented** | 0 |
| 0021 | [Better Auth tables written by hand](0021-better-auth-tables.md) | **Implemented** | 0, 3 |
| 0022 | [Neon over WebSockets on networks that block port 5432](0022-neon-websocket-transport.md) | **Implemented** | 0 |
| 0023 | [The step runner: one safe "advance" call, compare-and-set, and a sweeper](0023-step-runner.md) | **Implemented** | 1 |
| 0024 | [Provider adapters: thin `fetch` clients, typed errors, and fakes](0024-provider-adapters.md) | **Implemented** | 1 |
| 0025 | [The worker: one pg-boss queue, real ffmpeg, and a developer CLI](0025-worker-queue-cli.md) | **Implemented** | 1 |
| 0026 | [The music library lives in storage, not in git](0026-music-library-in-storage.md) | **Implemented** | 1 |
| 0027 | [OpenAI or Claude, chosen by one setting](0027-openai-or-claude.md) | **Implemented** | 1 |
| 0028 | [Optional Telegram delivery, chosen per job](0028-optional-telegram-delivery.md) | **Implemented** | 1 |
| 0029 | [Video on Veo 3.1 Lite through KIE's market jobs API](0029-veo-3-1-lite.md) | **Implemented** | 1 |
| 0030 | [Build the admin panel and store portal before calibration](0030-ui-before-calibration.md) | Accepted | 1–4 |
| 0031 | [The web app: Next.js 16, Better Auth, one code path for admin and store](0031-web-app.md) | **Implemented** (local) | 3, 4 |
| 0032 | [Suit photos upload straight from the browser to R2](0032-direct-uploads-to-r2.md) | **Implemented** | 3, 4 |
| 0033 | [Hosting: web on Vercel, worker on Railway, production only](0033-hosting-vercel-and-railway.md) | Accepted | 3 |
| 0034 | [A free 3D-photo loop on every photo job](0034-parallax-3d-photo.md) | **Implemented**, changed by 0036 | 1, 3, 4 |
| 0035 | [Rest when idle: the worker sleeps until the website wakes it](0035-rest-when-idle.md) | **Implemented** | 3 |
| 0036 | [The 3D photo on request, and a clearer face](0036-3d-photo-on-request.md) | **Implemented** | 1, 3, 4 |
| 0037 | [An "atelier" look for the sign-in pages](0037-atelier-sign-in.md) | **Implemented** | 3, 4 |
| 0038 | [Changing and resetting passwords without email](0038-passwords-without-email.md) | **Implemented** | 3, 4 |
| 0039 | [KIE balance and LLM spending on the admin dashboard](0039-provider-balances.md) | **Implemented** | 1, 3 |
| 0040 | [The app icon: a jacket's lapels](0040-app-icon.md) | **Implemented** | 3, 4 |
