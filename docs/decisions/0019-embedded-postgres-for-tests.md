# 0019 · Tests run on a real, throwaway Postgres

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 0

## Context
The ledger depends on row locks, triggers, partial indexes and check constraints. Mocks or SQLite cannot prove any of that.

## Decision
The `@sms/db` test suite starts its own Postgres 18 through the `embedded-postgres` package, applies the real migrations, and stops it afterwards.

## Why
- Nothing to install and no account needed, on Windows, macOS and in GitHub Actions.
- The same migrations as production, so tests also prove the migrations apply cleanly.
- The same major version as Neon (18.7, checked with `pnpm db:check` on 2026-12-15).
- We turned down Docker (not installed here, and slower to start) and a shared Neon test branch (needs network and credentials, and parallel runs would collide).

## How it works
`packages/db/test/global-setup.ts`:
1. Makes a temp folder and finds a free port.
2. Starts Postgres, creates `sms_test`, runs `runMigrations`.
3. Passes the URL to tests through Vitest's `provide` / `inject`.
4. Stops Postgres and deletes the folder after the run.

Tests in different files share one database, so each test creates its own brands with random names and never depends on global counts. `test/helpers.ts` has `useDb`, `makeBrand`, `makeAdmin` and `makeOwner`.

## How it was implemented
Versions: `embedded-postgres@18.7.0-beta.19` (first 17.9, moved to 18.7 once Neon showed it runs 18.7). Every release of this package carries a "-beta" tag; that's how it numbers versions, not a sign of instability in Postgres itself. Its platform binaries need install scripts, which are allowed in `pnpm-workspace.yaml` → `allowBuilds`. A full run takes about 8–11 seconds on this machine.

**Encoding (Phase 1):** on Windows, `initdb` uses the system code page, so the cluster was created in WIN1252. It could not store the 👔 in the V5 caption prompt. `test/global-setup.ts` now passes `initdbFlags: ['--encoding=UTF8', '--locale=C']`, which matches Neon. `packages/pipeline` reuses the same setup file through its `vitest.config.ts`.

## Revisit when
Tests need extensions that the embedded build lacks (for example `pgvector`). Then switch to a Neon branch per CI run.
