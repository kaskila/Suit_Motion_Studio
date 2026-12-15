# 0002 · Two programs, one Postgres

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1, 3

## Context
Video jobs take 5–20 minutes and need ffmpeg. Vercel functions have time limits and no ffmpeg.

## Decision
A web app on Vercel and a worker in a container. They never call each other. They share Postgres, including the queue.

## Why
Either program can restart without losing work, and slow work never blocks a page load.

## How it works
The web app writes jobs and enqueues them. The worker picks them up, runs the steps, and writes the results back. The web app only reads to show progress. See [01-architecture.md](../01-architecture.md).

## How it was implemented
Not implemented yet. `apps/web` and `apps/worker` arrive in Phases 1 and 3.

## Revisit when
Never, in practice.
