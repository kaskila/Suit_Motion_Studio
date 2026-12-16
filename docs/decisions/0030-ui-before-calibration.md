# 0030 · Build the admin panel and store portal before calibration

- **Status:** Accepted
- **Date:** 2026-12-16
- **Phase:** 1–4

## Context
The build plan ([04-build-plan.md](../04-build-plan.md)) puts the admin panel and store portal behind two gates: Gate 1 (quality and cost, after calibrating the judge on 30 suits) and Gate 2 (at least 3 of 5 pilot stores agree to pay). On 2026-12-16 one real photo job and one real video job had been delivered, but calibration, the crash test and recorded fixtures had not been done.

## Decision
The owner chose to build Phase 3 (admin panel) and Phase 4 (store portal) now, and to do the remaining Phase 1 tests and Phase 2 calibration later.

## Why
- The pilot stores need something to see and use; the CLI works only for the admin.
- The UI reuses the pipeline as it is, so the work is not wasted if calibration changes thresholds or prompts.
- Turned down: waiting for Gate 1. It keeps the plan's order, but delays what the pilot stores can see.

## How it works
Nothing about the gates is removed: they still decide whether to **launch**. Until calibration is done, quality thresholds stay at their starting values, and every job that fails a check goes to a person (`autoDeliverFlagged` is off for pilot stores).

## How it was implemented
See [0031](0031-web-app.md).

Still to do from Phase 1: the crash test against the real worker, and recorded fixtures. Still to do from Phase 2: everything (30 suits, `pnpm qa:calibrate`, the cost report).

## Revisit when
Before inviting a store that pays: Gate 1 must be passed first.
