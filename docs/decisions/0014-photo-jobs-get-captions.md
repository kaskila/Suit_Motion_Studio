# 0014 · Photo jobs get captions too

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 1

## Decision
Photo jobs also run the `captions` step. This changes the original spec, which gave captions to video jobs only.

## Why
Captions cost almost nothing and stores post photos as well.

## How it was implemented
`flowFor` in `packages/pipeline/src/flow.ts` puts `captions` in every job type, including photo jobs: analyze → image → image_qa → captions → deliver. Tested end to end in `pipeline.test.ts` ("a photo job is delivered with a photo, five labelled captions and settled credits").
