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
| 0003 | [pg-boss for the queue](0003-pg-boss-queue.md) | Accepted | 1 |
| 0004 | [KIE callbacks first, polling as a backup](0004-kie-callbacks-with-polling-backup.md) | Accepted | 1 |
| 0005 | [Never resubmit a step left in `submitting`](0005-never-resubmit-submitting.md) | Accepted | 1 |
| 0006 | [KIE extend returns only the new 8 seconds](0006-kie-extend-returns-8s.md) | Accepted | 1 |
| 0007 | [ffmpeg on the worker instead of fal.ai](0007-ffmpeg-on-worker.md) | Accepted | 1 |
| 0008 | [One music track across the full video](0008-single-music-track.md) | Accepted | 1 |
| 0009 | [The video is checked, not only the image](0009-video-fidelity-check.md) | Accepted | 1–2 |
| 0010 | [QA total computed in code](0010-qa-score-in-code.md) | Accepted | 1 |
| 0011 | [Credit ledger: append-only, locked per brand](0011-credit-ledger-locking.md) | **Implemented** | 0 |
| 0012 | [Cloudflare R2 for files](0012-r2-storage.md) | Accepted | 1 |
| 0013 | [The AI label is added by code](0013-ai-label-by-code.md) | Accepted | 1 |
| 0014 | [Photo jobs get captions too](0014-photo-jobs-get-captions.md) | Accepted | 1 |
| 0015 | [Worker and CLI before any UI](0015-worker-cli-first.md) | Accepted | 1–2 |
| 0016 | [Manual credits for the pilot](0016-manual-credits-for-pilot.md) | Accepted | 3, 5 |
| 0017 | [Tenant isolation through `forBrand` and `asAdmin`](0017-tenant-isolation.md) | **Implemented** | 0 |
| 0018 | [Only `@sms/config` reads environment variables](0018-config-single-env-reader.md) | **Implemented** | 0 |
| 0019 | [Tests run on a real, throwaway Postgres](0019-embedded-postgres-for-tests.md) | **Implemented** | 0 |
| 0020 | [Monorepo tooling](0020-monorepo-tooling.md) | **Implemented** | 0 |
| 0021 | [Better Auth tables written by hand](0021-better-auth-tables.md) | **Implemented** | 0, 3 |
| 0022 | [Neon over WebSockets on networks that block port 5432](0022-neon-websocket-transport.md) | **Implemented** | 0 |
