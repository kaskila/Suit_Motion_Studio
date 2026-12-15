# 0001 · Standalone platform, no n8n

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** All

## Context
V5 runs as one n8n workflow for one operator. Paying stores need separate accounts, credits, cost tracking and jobs that survive a crash.

## Decision
Build a standalone TypeScript platform. V5 stays as the behaviour reference until Phase 3 replaces it.

## Why
- Multi-tenancy, a credit ledger and resumable jobs are natural in a database-backed app and awkward on a workflow canvas.
- It avoids the open question of whether the n8n licence allows hosting many clients on one instance.
- Providers sit behind adapters, so a vendor can be swapped.

## How it works
See [01-architecture.md](../01-architecture.md).

## How it was implemented
Phase 0 created the monorepo. See [0020](0020-monorepo-tooling.md).

## Revisit when
Never, unless the business model changes.
