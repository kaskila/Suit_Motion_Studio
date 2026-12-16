# 0027 · OpenAI or Claude, chosen by one setting

- **Status:** Implemented
- **Date:** 2026-12-16
- **Phase:** 1

## Context
The pipeline uses a language model for six jobs: analysing the suit photo, writing the image prompt, judging fidelity, writing the two video prompts, and writing captions. Slice 1 used OpenAI only. The first real run stopped because the OpenAI account had no credit, and we want to be able to compare Claude on quality and cost during Phase 2 calibration.

## Decision
Add a Claude adapter behind the same `LlmClient` interface, and choose the provider with `LLM_PROVIDER=openai|anthropic` (default `openai`). Nothing in the pipeline knows which one is used.

## Why
- The steps already depended only on `LlmClient` ([0024](0024-provider-adapters.md)), so this is one new file and a switch, not a change to the pipeline.
- Two providers mean a job can run when one account is empty or down, and calibration can measure which judge agrees with a human more often.
- The Claude adapter uses Anthropic's official SDK (`@anthropic-ai/sdk`) instead of raw `fetch`, unlike the OpenAI adapter. The SDK brings structured outputs from our zod schemas, typed errors, and its own retries.
- One provider per worker, not per step, for now: simpler to reason about and to cost. A per-purpose choice can come after calibration if one model is better at judging and the other at writing.

## How it works
- **Models:** `ANTHROPIC_VISION_MODEL` and `ANTHROPIC_TEXT_MODEL`, both defaulting to `claude-opus-5-5`. A cheaper model, for example `claude-sonnet-5-5` or `claude-haiku-5-5` for captions, is a setting change, best decided with calibration numbers.
- **Images** are passed by URL (our 24-hour signed R2 links), like with OpenAI.
- **JSON answers** use structured outputs (`output_config.format` built from the zod schema), so the answer is valid JSON of the right shape. Our zod schema still checks it afterwards, because it holds rules JSON Schema cannot express, such as "exactly five captions".
- **Effort:** Claude Opus 5.5 always thinks; `effort` sets how hard. Suit analysis and the judge use `high`, because they decide whether the store gets the right suit. Prompts and captions use `medium`.
- **Refusals:** requests carry server-side fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). If the model declines, Anthropic retries on a suitable fallback model in the same call. If the whole chain declines, the step fails as `content_policy` and the job goes to review, as with OpenAI. The cost is computed for the model that actually answered.
- **Errors** map to the same `ProviderError` kinds as OpenAI. Anthropic's out-of-credit answer (HTTP 400, "credit balance is too low") is `insufficient_balance`: not retried, and the admin is alerted.
- **Credentials:** `ANTHROPIC_API_KEY` in `.env`. On a laptop it can stay empty after `ant auth login`, which the SDK picks up. Servers need the key.

## How it was implemented
- `packages/providers/src/anthropic.ts`: `AnthropicClient` (`text` with `beta.messages.create`, `json` with `beta.messages.parse` and `betaZodOutputFormat`) and `claudeCostFor`.
- `packages/providers/src/http.ts`: `kindForStatus` recognises out-of-credit wording on 400 and 429.
- `packages/config`: groups `llm` (`LLM_PROVIDER`) and `anthropic`, plus `PRICES.anthropicPerMillionTokens` (Opus 5.5 $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50, and the possible fallback models).
- `apps/worker/src/deps.ts`: `buildLlm(log)` picks the adapter. Only the chosen provider's settings are required.
- Tests:
  - `packages/providers/test/anthropic.test.ts` (7), against scripted HTTP answers in the Messages API shape: images by URL, structured output, effort per purpose, signed URLs redacted from the stored request, schema mismatch, refusal, fallback-model cost, out of credit, bad key, overloaded.
  - `packages/config/test/env.test.ts`: provider choice and defaults.
- Not yet run against the real API: that needs an Anthropic key or `ant auth login`.

## Revisit when
Calibration shows one provider judges clearly better or cheaper. Then make it the default, or choose per purpose.
