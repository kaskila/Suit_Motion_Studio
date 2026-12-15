# 0018 · Only `@sms/config` reads environment variables

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 0

## Decision
Every setting comes from `loadEnv([...groups])` in `packages/config`. Variables are grouped (`db`, `kie`, `openai`, `storage`, `email`, `alerts`, `auth`, `monitoring`, `payments`, plus `core`, which is always loaded). A program asks only for the groups it uses.

## Why
- A missing key fails at startup with one message that lists every problem, not halfway through a paid job.
- Error messages name the variables, never their values, so secrets can't leak into logs.
- The worker doesn't need payment keys and the tests don't need provider keys.

## How it works
`loadEnv(['db', 'kie'])` returns a typed object with `DATABASE_URL`, `KIE_API_KEY`, `KIE_CALLBACK_BASE_URL`, `NODE_ENV`, `LOG_LEVEL` and `FAKE_PROVIDERS`, or throws `EnvError`. `FAKE_PROVIDERS=1` (Phase 1) swaps paid providers for instant fakes.

Defaults that aren't secrets live in `packages/config/src/constants.ts`: poll limits, retry counts, QA weights and thresholds, credit cost per job type, upload limits, signed-link lifetimes, retention days.

## How it was implemented
- `packages/config/src/env.ts`, `constants.ts`, tests in `packages/config/test/env.test.ts`. The tests check one error for many problems, no values in messages, and that the QA weights add up to 1.
- ESLint rule `no-restricted-properties` blocks `process.env` everywhere except `packages/config`, config files and tests.
- `.env.example` lists every variable, grouped by the phase that needs it.
