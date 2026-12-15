# 0011 · Credit ledger: append-only, locked per brand

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 0

## Context
Credits are money. Two jobs started at the same moment must not both pass the balance check, a refund must never happen twice, and history must never be edited.

## Decision
- Every credit change happens in a transaction that first locks the brand row (`SELECT … FOR UPDATE`).
- A job is created and its credits are held in the **same** transaction.
- The ledger is append-only, enforced by a database trigger.
- The brand row keeps a cached `creditBalance`, updated in the same transaction as each ledger row. The ledger stays the source of truth, and a check compares the two.

## Why
- Locking the brand row lines up all credit changes for one brand, one after the other. Other brands are not blocked.
- A cached balance makes reading a balance one cheap query, and the lock row is the same row that is updated.
- We turned down "read the latest `balanceAfter` ordered by `createdAt`": `now()` is the time the *transaction started*, so a transaction that started earlier but got the lock later would write an older timestamp. A `seq` identity column gives the real order instead.
- We turned down `SERIALIZABLE` isolation: it works, but callers would have to retry on serialization errors, which is harder to get right.

## How it works

```mermaid
sequenceDiagram
  participant A as Job request A
  participant B as Job request B
  participant DB as Postgres
  A->>DB: BEGIN, lock brand row (balance 1)
  B->>DB: BEGIN, lock brand row (waits)
  A->>DB: insert job, insert ledger hold -1 (balanceAfter 0), set balance 0
  A->>DB: COMMIT
  DB-->>B: lock granted (balance 0)
  B->>DB: 0 - 1 < 0 → InsufficientCreditsError, ROLLBACK
```

| Event | Ledger row | Repeat call |
| --- | --- | --- |
| Job created | `hold`, delta −cost | Impossible: a unique index allows one hold per job |
| Delivered | `settle`, delta 0 | Returns `already_settled` |
| Failed or rejected | `refund`, delta +cost | Returns `already_refunded` |
| Settle after refund, or refund after settle | — | `LedgerConflictError` |
| Admin grant or adjustment | `pilot_grant` / `adjustment`, with actor and note | Each is a new row |

Database rules that back up the code:
- `brand.credit_balance >= 0` and `credit_ledger.balance_after >= 0` (check constraints).
- The sign of `delta` must match the reason (hold < 0, settle = 0, refund / purchase / grant > 0).
- Hold, settle and refund rows must point to a job.
- One hold, one settle and one refund per job (partial unique indexes). One purchase per payment.
- UPDATE, DELETE and TRUNCATE on `credit_ledger` raise an error (trigger).

## How it was implemented

| File | What |
| --- | --- |
| `packages/db/src/ledger.ts` | `lockBrand`, `writeEntry` (the only code that changes a balance), `changeCredits`, `settleJob`, `refundJob`, `verifyLedger` |
| `packages/db/src/jobs.ts` | `createJobWithHold`: lock → suspended check → daily cap → insert job → hold, all in one transaction |
| `packages/db/src/schema.ts` | `brand.creditBalance`, `creditLedger` with `seq`, check constraints and partial unique indexes |
| `packages/db/migrations/0001_credit_ledger_append_only.sql` | Trigger that rejects UPDATE, DELETE and TRUNCATE |
| `packages/db/test/ledger.test.ts` | The proof (below) |

Tests that prove it, run against a real Postgres 18:
- 20 one-credit jobs at once on a balance of 10: exactly 10 succeed, the balance ends at 0.
- 20 four-credit jobs at once on a balance of 10: exactly 2 succeed, 2 credits left.
- After a concurrent burst, every `balanceAfter` equals the running sum of deltas, with no gaps.
- 5 refunds of the same job at once: one refunds, four return `already_refunded`.
- UPDATE, DELETE and TRUNCATE on the ledger are rejected.
- `verifyLedger` reports a brand whose cached balance was tampered with.

The daily job cap counts jobs since midnight in `Africa/Lusaka` time, checked inside the same locked transaction, so concurrent requests cannot go over it either.

## Revisit when
A single brand creates jobs so fast that the brand lock becomes a bottleneck. That's very unlikely: the lock is held for a few milliseconds.
