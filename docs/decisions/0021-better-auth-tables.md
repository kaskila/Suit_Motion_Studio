# 0021 · Better Auth tables written by hand

- **Status:** Implemented (to check in Phase 3)
- **Date:** 2026-12-15
- **Phase:** 0, 3

## Decision
The `user`, `session`, `account` and `verification` tables are defined in our Drizzle schema now, matching Better Auth's core schema. Two extra fields are on `user`: `role` (`owner | admin`) and `brandId`. User IDs are text, as Better Auth expects.

## Why
Ledger rows, audit rows and jobs reference users, so the table must exist in Phase 0, long before the login pages.

## How it works
A check constraint requires owners to have a `brandId`. Admins have none.

## How it was implemented
`packages/db/src/schema.ts`. In Phase 3, run Better Auth's schema generator against this schema and fix any differences in a new migration. Declare `role` and `brandId` as `additionalFields` in the Better Auth config.
