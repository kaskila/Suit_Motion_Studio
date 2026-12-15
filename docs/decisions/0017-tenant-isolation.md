# 0017 · Tenant isolation through `forBrand` and `asAdmin`

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 0

## Context
The most important security rule: one store can never see another store's jobs, files, captions or credits.

## Decision
Application code reaches brand data only through two entry points in `packages/db/src/scoped.ts`:
- `forBrand(db, brandId)`: every query filters by `brandId`. Store owner requests use only this.
- `asAdmin(db, userId)`: checks that the user is an admin before returning anything, and writes an `AuditLog` row for every change, in the same transaction as the change.

## Why
One shared layer is easier to test than filters spread through route handlers. We considered Postgres row-level security. It is stronger, but harder to use with a connection pool and with Neon's pooler. We may add it later as a second layer.

## How it works
- Tables without their own `brandId` (steps, captions) are reached through a join to `job` with `job.brandId = scope.brandId`. A wrong job ID returns nothing, not an error. That way, nothing reveals that another brand's job exists.
- `forBrand().brand.updateProfile` accepts only profile fields. Credits, caps and status change only through `asAdmin`.
- `asAdmin().brand(id)` gives an admin the brand's own view for support, without auditing reads.
- Audited actions so far: `brand.create`, `brand.set_status`, `brand.set_daily_cap`, `credit.adjust`, `credit.grant`, `job.reject`.

## How it was implemented
- `packages/db/src/scoped.ts`
- `packages/db/test/isolation.test.ts` creates brands A and B, each with jobs, a step, a caption and an asset. It checks that A's scope gets `null` or an empty list for every one of B's items: job get and list, steps, captions, asset get and list, credit history and balance, profile updates. It also checks that `asAdmin` refuses owners and unknown users, and that grants and rejections write audit rows.

**Rule for future code:** route handlers and workers must not import `schema` tables to query brand data directly. Add a method to `forBrand` instead. The pipeline worker (Phase 1) will get its own narrow `forJob(jobId)` scope.

## Revisit when
Adding team members per brand, or if a security review asks for row-level security.
