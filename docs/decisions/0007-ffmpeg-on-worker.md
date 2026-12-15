# 0007 · ffmpeg on the worker instead of fal.ai

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1

## Decision
Join clips, replace audio, take QA frames and make thumbnails with ffmpeg inside the worker container.

## Why
One less vendor and cost, and all video handling in one place. In V5, the fal.ai node also had no credential attached.

## How it works
See the commands under "Merge and audio" in [02-pipeline.md](../02-pipeline.md).

## How it was implemented
Not implemented yet (Phase 1).

## Revisit when
Worker CPU becomes the bottleneck.
