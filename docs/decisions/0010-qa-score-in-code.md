# 0010 · QA total computed in code

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 1

## Decision
The vision judge returns a 0–10 score per aspect. Code applies the weights (colour 30, pattern 20, lapel 15, buttons 15, fit 10, defects 10) and the rule that colour must be ≥ 7.

## Why
The model can't inflate the result, and weights can change without a prompt change.

## How it was implemented
Phase 0 stored the weights and thresholds as defaults in `packages/config` (`QA_WEIGHTS`, `QA_THRESHOLDS`). Phase 1 added:
- **Scoring:** `packages/pipeline/src/qa.ts` has `fidelityScore`, `judgeImage` (score ≥ 80 and colour ≥ 7), `judgeVideo` (every frame colour ≥ 7, lowest frame ≥ 70) and `judgeDirectImage` (defects ≥ 7 when there is no original to compare against).
- **The judge's answer:** the `JudgeAnswer` zod schema in `schemas.ts` covers the six aspect scores (0–10), the mismatches and a correction. The `image_judge` prompt (`packages/prompts/src/image-judge.ts`) never asks for a total.
- **Results:** each judgement is a `qa_result` row. Video checks store their four frames as `qa_frame` assets, so the review screen can show them.
- **QA loops:** run by the step runner ([0023](0023-step-runner.md)).
- **Tests:** `units.test.ts` covers the thresholds; `pipeline.test.ts` covers regeneration with corrections, the best of three kept, the judge being down, and a video redone once.

## Revisit when
Calibration.
