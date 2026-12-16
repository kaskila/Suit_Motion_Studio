# 0013 · The AI label is added by code

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 1

## Decision
The captions step adds the AI label (`#AIgenerated`, plus a short line on Facebook and LinkedIn) after the LLM returns. The portal also shows the label on every output.

## Why
It has to be on every output, so it is not left to the model.

## How it was implemented
`packages/pipeline/src/captions.ts`:
- `withAiLabel` adds `#AIgenerated` to every caption (`AI_LABEL` in `@sms/config`). On Facebook and LinkedIn it also adds the line "Visual created with AI."
- It never adds the label twice, and it ignores letter case when checking.
- `finishCaptions` shortens a caption that is too long so the label always fits within `CAPTION_MAX_CHARS` (2,200).
- The `captions` prompt tells the model not to add any AI label itself.
- Tests: `units.test.ts`.
