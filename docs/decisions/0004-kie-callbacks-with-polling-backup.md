# 0004 · KIE callbacks first, polling as a backup

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1

## Context
V5 only polls. A worker crash between submitting and saving the task ID leaves a paid task we don't know about.

## Decision
Every paid step registers a callback URL with a random token for that step, and keeps polling at the V5 intervals (30 s for images, 60 s for video, 20 polls max) as a backup.

## Why
Fewer polls, and a way to learn about tasks the worker lost track of.

## How it works
See the sequence diagram in [02-pipeline.md](../02-pipeline.md). The callback is trusted only after one confirming poll.

## How it was implemented
Not implemented yet (Phase 1). Depends on open question O2.

## Revisit when
KIE changes its callback behaviour.
