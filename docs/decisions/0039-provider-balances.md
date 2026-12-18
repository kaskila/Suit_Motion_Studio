# 0039 · KIE balance and LLM spending on the admin dashboard

- **Status:** Implemented
- **Date:** 2026-12-18
- **Phase:** 1, 3 (pipeline and admin panel)

## Context
Every job spends money with two providers:
- **KIE** for the model photo and the video. A photo job takes 6 credits, and a video job takes 66 (6 + 30 + 30). One credit is about $0.005.
- **The LLM** (Claude or OpenAI, [0027](0027-openai-or-claude.md)) for the suit analysis, the image prompt, the image check and the captions.

The admin could see neither without signing in to each provider's site. If KIE runs out, jobs start failing at the image step, and the admin only finds out from the failure.

What each provider makes available:
- **KIE** answers `GET /api/v1/chat/credit` with the account's remaining credits, using the same API key the worker already has.
- **Anthropic** has no API that returns the remaining prepaid balance. Its Admin API cost reports need a separate `sk-ant-admin` key with organisation-wide rights. The owner chose **spending only, no balance** for Claude.

## Decision
1. **The worker reads the KIE balance; the website never calls KIE.**
   - It reads the balance when it starts, and after each paid KIE step: after submitting, and when a task finishes or fails.
   - It reads at most once every 10 seconds, and shares a read already in flight (`PROVIDER_BALANCE.kieMinGapSeconds`).
   - It saves the number in a one-row-per-provider table, `provider_balance`, with the time of the read.
   - A failed read is logged and skipped. It never fails or delays a job.
   - `KIE_API_KEY` stays on Railway only, as before.
2. **A low-balance warning below 100 KIE credits** (`PROVIDER_BALANCE.kieLowCredits`), which is enough for about 16 photo jobs or one video job.
   - The admin dashboard shows a red banner that links to kie.ai.
   - The worker sends one admin alert when the balance drops below the limit. It alerts again only after a top-up takes the balance back above it.
3. **Every LLM call is recorded** in a new `llm_usage` table, with:
   - the job and step;
   - the provider (`anthropic` for `claude*` models, otherwise `openai`);
   - the model, the purpose, and the cost the client already works out.

   The runner wraps the LLM client per step (`meteredLlm`). A failed record is logged, never thrown. The job's total cost is unchanged: this only splits out the LLM part.
4. **A "Providers" card on the admin dashboard** shows:
   - **KIE:** credits, about how many dollars that is, how many photo or video jobs it covers, and when the worker last read it.
   - **LLM spending** per provider: today, this month and last month, in Zambian time (UTC+2).
   - The average LLM cost per delivered photo job and video job over the last 30 days.
   - A note that Anthropic's remaining balance is under Billing in the Anthropic Console.

## Why
- **No new secrets or settings.** The KIE key stays with the worker, and Claude needs no admin key.
- **Free and restful.** No new schedule wakes the worker or the database ([0035](0035-rest-when-idle.md)). The balance is read only while the worker is already busy, so it is at most one job old.
- **A warning before the failure, not after.** 100 credits leaves room for the jobs already running.
- **Honest about Claude.** We show what we spent, which we know exactly, and point to the Console for what is left, rather than guessing.

## Trade-offs
- The KIE figure can be stale: it is the number from the worker's last run. The card shows when it was read. A top-up shows only after the next job, or after the worker next starts.
- KIE spending outside this app (other projects on the same key) shows in the balance but not in any job.
- LLM costs are the clients' estimates from token counts and list prices. They can differ slightly from the provider's bill.
- The Claude warning the owner asked for ("below $3") cannot exist without a balance. If wanted, a monthly spending limit can warn instead.

## How it was tested
- **Providers** (`packages/providers/test/kie.test.ts`): the credit request's URL, method and key, and the parsed number; text numbers parse, while a non-200 answer or a missing number throws.
- **Pipeline** (`packages/pipeline/test/balance.test.ts`):
  - a video job reads the balance after each paid step and saves 500 − 66;
  - one alert on dropping below the limit, and another only after a top-up;
  - a failing balance read still delivers the job;
  - the 10-second gap, and forced reads;
  - every LLM call of a photo job is recorded with its step, purpose and cost;
  - `llmProviderOf`.
- **Database** (`packages/db/test/spend.test.ts`):
  - spending per provider inside a window only;
  - the average per delivered job, by type, with failed jobs left out;
  - one balance row per provider.
- **Web** (`apps/web/test/spend.test.ts`):
  - day and month starts in Zambian time, across a month and a year boundary;
  - credits turned into dollars and jobs left;
  - the low flag at 99 and 100.
- **Checks:** typecheck, lint, formatting and `next build` pass. Migration `0004_provider_spend` was applied to the dev database.

## Deployment
Migration `0004_provider_spend` adds the two tables. Railway runs it before deploying the worker. There are no new settings.

## Revisit when
- **Anthropic offers a balance API, or the owner wants the Admin API.** Then add Claude's balance next to KIE's.
- **The owner wants a Claude spending warning.** Then add a monthly limit to `PROVIDER_BALANCE` and the same banner.
- **The KIE key is shared with other projects.** Then the "jobs left" figure overstates what this app has.
