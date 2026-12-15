# 0008 · One music track across the full video

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1

## Context
Each Veo clip makes its own audio, so the music changes at the 8 s join.

## Decision
By default, drop Veo's audio and lay one licensed instrumental track, chosen by suit type, over the full video. A job option `keepVeoAudio` keeps Veo's audio with a 0.5 s crossfade, for testing.

## Why
Smooth sound, and clear music rights.

## How it was implemented
Not implemented yet (Phase 1). Music source is open question O10.

## Revisit when
Veo's audio stays smooth across the join in 10 calibration videos.
