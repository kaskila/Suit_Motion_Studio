# 0024 · Provider adapters: thin `fetch` clients, typed errors, and fakes

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 1

## Context
The pipeline talks to KIE (images and Veo), OpenAI (analysis, judge, prompt writing, captions), R2 (files), Resend (email) and Telegram (admin alerts). It needs to decide what to do on failure without knowing which vendor failed. Tests and local work must run without spending money (`FAKE_PROVIDERS`).

## Decision
- `@sms/providers` defines small interfaces (`ImageGenerator`, `VideoGenerator`, `LlmClient`, `FileStore`, `Mailer`, `AdminAlerts`). It has one real adapter and one fake for each.
- KIE, OpenAI, Resend and Telegram are called with plain `fetch`, with no vendor SDK. R2 uses the AWS S3 client, because S3 request signing is not worth writing by hand.
- Every failure becomes one `ProviderError` with:
  - a `kind`, such as `rate_limited`, `unavailable`, `timeout`, `content_policy` or `insufficient_balance`
  - `retryable`
  - `maybeAccepted`, which is true when a request was sent but no answer came back

## Why
- **Thin clients:** each parsing function can be tested against saved responses. That's how V5's real shapes (`data.state`, `data.resultJson`, `data.successFlag`, `data.response.resultUrls`) are pinned down.
- **`maybeAccepted`** is what lets the runner keep the never-resubmit rule ([0005](0005-never-resubmit-submitting.md)) without knowing anything about HTTP.
- **OpenAI JSON mode** (`response_format: json_object`) plus a zod check works with any chat model. Strict JSON-schema mode needs a schema written in a special way for each model version. A wrong shape is a `bad_response`, and the step retries it as a new attempt.
- **Turned down:**
  - the OpenAI SDK, which would be a larger dependency and harder to test against fixtures
  - a separate `VisionJudge` interface: the judge is just an `LlmClient.json` call with the `image_judge` prompt, and its prompt lives in `PromptVersion` like every other prompt

## How it works
**KIE (`kie.ts`)**
- Images: `POST /api/v1/jobs/createTask` with model `gpt-image-2-image-to-image`, `input.input_urls` and `aspect_ratio 9:16`. Polled at `GET /api/v1/jobs/recordInfo`.
- Veo: first built on `POST /api/v1/veo/generate` with `veo3_fast`. That tier was withdrawn on 2026-12-09; video now uses Veo 3.1 Lite through the market jobs API ([0029](0029-veo-3-1-lite.md)).
- `callBackUrl` is sent only when a public callback URL is set.
- KIE's own `code` in the body is mapped to a kind: 402 means out of credit, 429 means rate limited, 455 and 5xx mean unavailable, 501 means generation failed.
- Failure messages that mention a content policy or safety filter become `content_policy`, which is not retried.

**OpenAI (`openai.ts`)**
- Calls with images use `OPENAI_VISION_MODEL` (default `gpt-4.1`); text-only calls use `OPENAI_TEXT_MODEL` (default `gpt-4.1-mini`).
- 429, 5xx and timeouts are retried twice inside the call.
- Cost comes from the token counts and the price table in `@sms/config` (`PRICES`). The prices are placeholders until the Phase 2 cost report. An unknown model is costed at 0, with a warning.

**R2 (`r2.ts`)**
- Uses the S3 API at `https://{account}.r2.cloudflarestorage.com` with region `auto`.
- `putFromUrl` downloads a provider output and stores it; repeating it is safe.
- `signedUrl` gives links that expire (15 minutes for viewing, 24 hours for providers).

**Notifications**
- Resend and Telegram adapters, plus versions that write to the log (`LogMailer`, `LogAlerts`) for a laptop with no keys.
- Telegram messages are sent as plain text, so job data is never read as markup.

**Stored traffic**
- Each step keeps its request and response (`requestJson`, `responseJson`) for debugging.
- `redactUrls` removes the query string from every URL first, because a signed link stays valid for 24 hours.

**Fakes (`fake.ts`)**
- `FakeKie` creates tasks in memory and can be scripted per task kind:
  - submit: `ok`, `reject`, or `lost` (the task is created but the answer is lost)
  - result: `success`, `fail` or `policy`
  - the number of polls that answer pending
- `FakeKie` counts submissions, so tests can prove there are no duplicates. Its task IDs are random, like real ones.
- `FakeLlm` answers by purpose. `FakeFileStore` keeps files in memory.
- The pipeline adds `FakeMedia`, `FakeMusic`, `FakeClock`, `TestQueue` and the default fake answers (`fakeLlmAnswers`).

## How it was implemented
- **Package:** `packages/providers`, containing `errors.ts`, `http.ts`, `types.ts`, `kie.ts`, `openai.ts`, `r2.ts`, `notify.ts` and `fake.ts`.
- **Tests:** 21 in `test/kie.test.ts` and `test/openai.test.ts`.
  - KIE: the request bodies match V5 exactly, poll parsing covers pending, success, failure and content policy, error codes are mapped, and a lost answer is marked `maybeAccepted`.
  - OpenAI: schema checks, cost, retrying 429 and 5xx, not retrying 400, and refusals.
- **Fixtures:** the files in `test/fixtures/*.synthetic.json` were written by hand from the V5 shapes. Phase 1 slice 3 replaces them with recorded real responses.
- **Configuration:** `KIE_CALLBACK_BASE_URL` is now optional. Empty means polling only, which suits a laptop KIE cannot reach. `OPENAI_VISION_MODEL` and `OPENAI_TEXT_MODEL` were added, and the `emailOptional` and `alertsOptional` env groups let a laptop run without Resend or Telegram.

- **Found in the first real run (2026-12-16):** OpenAI answers HTTP 429 not only for "too fast" but also when the account has no credit (`insufficient_quota`, `credit_balance_exhausted`). That was treated as a rate limit and retried 9 times over 3½ minutes. `kindForStatus` in `http.ts` now reads the body: a 429 that says the account is out of credit is `insufficient_balance`. It is not retried, and the admin alert names the provider. Test: `openai.test.ts`, "an account out of credit".

## Revisit when
- Recorded KIE responses differ from the V5-derived fixtures.
- OpenAI's JSON mode proves unreliable for a model we want: switch that call to strict structured outputs.
- KIE publishes prices per model: replace the `PRICES.kie` placeholders.
