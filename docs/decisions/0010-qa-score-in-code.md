# 0010 · QA total computed in code

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1

## Decision
The vision judge returns a 0–10 score per aspect. Code applies the weights (colour 30, pattern 20, lapel 15, buttons 15, fit 10, defects 10) and the rule that colour must be ≥ 7.

## Why
The model can't inflate the result, and weights can change without a prompt change.

## How it was implemented
Not implemented yet (Phase 1). Phase 0 stores the weights and thresholds as settings defaults in `packages/config`.

## Revisit when
Calibration.
