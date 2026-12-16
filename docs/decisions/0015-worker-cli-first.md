# 0015 · Worker and CLI before any UI

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 1–2

## Decision
Build the pipeline engine with a command-line tool first (`pnpm job run ...`), and use it to replace n8n for the admin's own jobs before building the admin panel or the portal.

## Why
A working replacement in about 3 weeks, real cost and quality numbers for Gate 1, and work that is needed whatever the pilot shows.

## How it was implemented
`apps/worker/src/cli.ts`: `pnpm job run | watch | status | approve | reject | replay` and `pnpm job music add | list`. See [0025](0025-worker-queue-cli.md).
