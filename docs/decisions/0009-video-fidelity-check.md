# 0009 · The video is checked, not only the image

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1–2

## Context
The product promises that the suit you see is the suit you get. Veo can change the suit while the person walks.

## Decision
Take frames at 2, 6, 10 and 14 s from the final video and judge each against the source photo. Pass if every frame has colour ≥ 7 and the lowest frame score is ≥ 70 (to be tuned in calibration). One video retry, then review.

## How it was implemented
Not implemented yet (Phase 1). Phase 0 added the `qa_frame` asset kind and the `video_qa` step kind.

## Revisit when
Calibration results (Phase 2).
