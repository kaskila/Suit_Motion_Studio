# 02 · Credits

Stores pay in credits: 1 for a photo job, 4 for a video job (placeholders until pricing is set). Code: `packages/db/src/ledger.ts`, `jobs.ts`, `scoped.ts`. Records: [0011](../decisions/0011-credit-ledger-locking.md), [0016](../decisions/0016-manual-credits-for-pilot.md), [0017](../decisions/0017-tenant-isolation.md).

## An append-only ledger

Credits are never edited in place. Every change is a new row in `credit_ledger` with a reason:

| Reason | When | Effect on balance |
| --- | --- | --- |
| `pilot_grant` / top-up | An admin adds credits | + |
| `hold` | A job starts | − (reserved) |
| `settle` | The job is delivered | 0 (the hold becomes final) |
| `refund` | The job fails or is rejected | + (the hold is returned) |

The brand's balance is also kept on the `brand` row for speed, and `verifyLedger` checks that it always equals the sum of the ledger rows.

Settle and refund are **idempotent**: running either twice for the same job does nothing the second time (`already_settled` / `already_refunded`). That matters because a step may be retried after a crash.

## Two jobs can't spend the same credits

When a job starts, `createJobWithHold` runs one transaction that:

1. locks the brand row (`SELECT … FOR UPDATE`), so any other job for the same brand waits;
2. checks the brand is active, under its daily job cap, and has enough credits;
3. writes the job and the `hold` row and lowers the balance;
4. commits, releasing the lock.

Without the lock, two uploads at the same moment could both see "4 credits left" and both start.

## Brands can't see each other's data

All store-facing queries go through **`forBrand(db, brandId)`**, which adds `brandId = …` to every query. Admin actions go through **`asAdmin(db, userId)`**, which checks the user's role and writes an audit row for every change in the same transaction. There is no third way into brand data.

For local runs, `ensureDevBrand` creates a "Demo Store" brand and tops it up. It refuses to run in production.
