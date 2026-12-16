# 03 · Data model

Postgres through Drizzle. Every table has `id` (uuid), `createdAt` and `updatedAt` unless noted. Money is in USD for costs and in the payment's own currency for payments. Amounts are stored as integers (cents, ngwee, credits) to avoid rounding errors.

```mermaid
erDiagram
  Brand ||--o{ User : "has owner"
  Brand ||--o{ Job : owns
  Brand ||--o{ CreditLedger : has
  Brand ||--o{ Payment : makes
  Job ||--o{ JobStep : runs
  Job ||--o{ Asset : produces
  Job ||--o{ Caption : has
  JobStep ||--o| QAResult : judged_by
  JobStep ||--o{ Asset : outputs
  User ||--o{ AuditLog : performs
```

## Tables

### User
Managed by Better Auth (it also adds `session`, `account` and `verification` tables).

| Field | Type | Notes |
| --- | --- | --- |
| email | text unique | |
| role | enum `owner \| admin` | |
| brandId | uuid null | Set for owners. Null for platform admins |

### Brand (the tenant)

| Field | Type | Notes |
| --- | --- | --- |
| name | text | |
| logoAssetId | uuid null | |
| colours | jsonb | `{ primary, secondary }` |
| locations | jsonb | `[ { label, city } ]`. The only place captions may name a location |
| whatsapp | text null | |
| defaultAudience | enum `men \| women` | |
| autoDeliverFlagged | bool default false | Trusted brands get flagged results with a warning instead of waiting for review |
| dailyJobCap | int default 10 | |
| status | enum `active \| suspended` | |
| creditBalance | int, ≥ 0 | Cached balance, changed only with a ledger row |

### Job

| Field | Type | Notes |
| --- | --- | --- |
| brandId | uuid | Indexed |
| type | enum `photo \| video` | |
| directImage | bool | Store photo is used as the first frame |
| audience | enum `men \| women` | |
| suitType | enum `wedding \| corporate \| casual_blazer \| custom \| mixed` | |
| scene | text null | Preset key. Null = default scene |
| options | jsonb | Skin tone, age band, build, `keepVeoAudio` |
| status | enum (see [02-pipeline.md](02-pipeline.md)) | |
| currentStep | enum step kind null | |
| suitSpec | jsonb null | Output of `analyze` |
| promptVersions | jsonb | `{ image_prompt: 3, ... }` |
| creditsHeld | int | |
| costUsdMicros | bigint | Sum of step costs, in millionths of a dollar |
| needsReview | bool | |
| reviewReason | text null | `qa_failed \| judge_unavailable \| submit_unknown \| content_policy` |
| failureReason | text null | |
| startedAt, finishedAt | timestamptz null | |

### JobStep (one row per attempt)

| Field | Type | Notes |
| --- | --- | --- |
| jobId | uuid | |
| kind | enum `analyze \| image \| image_qa \| video_1 \| extend \| merge \| video_qa \| captions \| deliver` | |
| attempt | int | Unique on `(jobId, kind, attempt)` |
| status | enum `pending \| running \| submitting \| waiting \| succeeded \| failed` | `running`: a step that works inside the worker. `submitting` → `waiting`: a paid KIE task ([0023](decisions/0023-step-runner.md)) |
| provider | text null | |
| providerTaskId | text null | Unique when set |
| callbackToken | text null | Random. Checked by the KIE webhook |
| pollCount | int default 0 | For information. The polling limit is on time, not on this count |
| lastPolledAt | timestamptz null | |
| callbackReceivedAt | timestamptz null | A callback newer than the last poll makes the worker poll at once |
| notBefore | timestamptz null | Backoff: the step does not start before this time |
| input | jsonb | The prompt (written once, before submitting) and judge corrections |
| output | jsonb null | The step's result in our terms: asset IDs, QA verdict. Later steps read it |
| requestJson, responseJson | jsonb null | Raw provider traffic for debugging, cleared after 30 days. Query strings of signed links are removed |
| costUsdMicros | bigint default 0 | |
| error | text null | |
| startedAt, finishedAt | timestamptz null | |

### Asset

| Field | Type | Notes |
| --- | --- | --- |
| brandId, jobId | uuid | |
| jobStepId | uuid null | The step that produced it |
| kind | enum `source_photo \| generated_image \| clip \| final_video \| thumbnail \| qa_frame \| logo` | |
| storageKey | text | R2 key: `brands/{brandId}/jobs/{jobId}/{kind}-{n}.{ext}` |
| mime, bytes | text, int | |
| isFinal | bool | The version delivered to the store |
| sourceUrl | text null | The provider link it was copied from (expires) |

### QAResult

| Field | Type | Notes |
| --- | --- | --- |
| jobStepId | uuid | The `image_qa` or `video_qa` step |
| candidateAssetId | uuid | The image or frame that was judged |
| verified | bool | False if the judge was unavailable |
| aspects | jsonb | `{ colour, pattern, lapel, buttons, fit, defects }`, each 0–10 |
| score | int | 0–100, computed in code |
| pass | bool | |
| mismatches | jsonb | `string[]` |
| correction | text | |

### Caption

| Field | Type | Notes |
| --- | --- | --- |
| jobId | uuid | |
| platform | enum `facebook \| instagram \| tiktok \| linkedin \| youtube_shorts` | Unique on `(jobId, platform)` |
| text | text | Already includes the AI label |

### CreditLedger (append-only)

| Field | Type | Notes |
| --- | --- | --- |
| brandId | uuid | |
| delta | int | Positive or negative |
| reason | enum `purchase \| hold \| settle \| refund \| adjustment \| pilot_grant` | |
| jobId | uuid null | |
| paymentId | uuid null | |
| actorUserId | uuid null | Set for admin adjustments |
| seq | bigint identity | True order of rows |
| balanceAfter | int, ≥ 0 | |
| note | text null | |

A trigger rejects `UPDATE`, `DELETE` and `TRUNCATE`. Partial unique indexes allow one hold, one settle and one refund per job.

### Payment

| Field | Type | Notes |
| --- | --- | --- |
| brandId | uuid | |
| provider | enum `manual \| flutterwave` | |
| providerRef | text unique | A webhook sent twice credits once |
| amountMinor | int | |
| currency | text | `ZMW` |
| credits | int | |
| status | enum `pending \| succeeded \| failed` | |

### PromptVersion

| Field | Type | Notes |
| --- | --- | --- |
| key | text | e.g. `image_prompt` |
| version | int | Unique on `(key, version)` |
| body | text | Template with `{{variables}}` |
| active | bool | One active per key (partial unique index) |
| notes | text | What changed |

### AuditLog

| Field | Type | Notes |
| --- | --- | --- |
| actorUserId | uuid | |
| action | text | `credit.adjust`, `job.approve`, `job.reject`, `job.replay`, `brand.suspend`, `prompt.activate` |
| targetType, targetId | text, uuid | |
| data | jsonb | Before and after |

### Setting
Key and value pairs for platform-wide settings: poll limits, QA thresholds, credit prices per job type. Editable in the admin panel and recorded in the audit log.

## Keeping the ledger consistent

Every credit change runs in one transaction that first locks the brand row. That way, two jobs started at the same moment cannot both pass the balance check. Full details and test results: [decisions/0011](decisions/0011-credit-ledger-locking.md).

```sql
BEGIN;
SELECT credit_balance FROM brand WHERE id = $1 FOR UPDATE;   -- one credit change per brand at a time
-- app: if credit_balance + delta < 0 → ROLLBACK, refuse
UPDATE brand SET credit_balance = credit_balance + $2 WHERE id = $1;
INSERT INTO credit_ledger (brand_id, delta, reason, job_id, balance_after)
VALUES ($1, $2, $3, $4, credit_balance + $2);
COMMIT;
```

- `brand.creditBalance` is a cached balance, changed only in `packages/db/src/ledger.ts`.
- `credit_ledger.seq` (an identity column) gives the true order of rows. `createdAt` can't, because `now()` is the time the transaction started.
- Creating the job and holding its credits happen in the **same** transaction, so a job never exists without its hold.
- A trigger rejects UPDATE, DELETE and TRUNCATE on `credit_ledger`.
- `verifyLedger()` (run nightly from Phase 5) checks that, for each brand, the cached balance, `SUM(delta)` and the latest `balanceAfter` are equal.

## Retention

| Data | Kept for |
| --- | --- |
| Source photos and outputs | 90 days by default, then deleted from R2. Asset rows are kept and marked deleted |
| `requestJson` / `responseJson` | 30 days |
| Ledger, payments, audit log | Permanently |

The final periods depend on the legal review (Zambia Data Protection Act 2021). See open question O7 in [decisions/open-questions.md](decisions/open-questions.md).
