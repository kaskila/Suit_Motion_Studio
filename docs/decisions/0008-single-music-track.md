# 0008 · One music track across the full video

- **Status:** Implemented (no tracks yet: O10)
- **Date:** 2026-12-15
- **Phase:** 1

## Context
Each Veo clip makes its own audio, so the music changes at the 8 s join.

## Decision
By default, drop Veo's audio and lay one licensed instrumental track, chosen by suit type, over the full video. A job option `keepVeoAudio` keeps Veo's audio with a 0.5 s crossfade, for testing.

## Why
Smooth sound, and clear music rights.

## How it was implemented
The merge step (`packages/pipeline/src/steps/local.ts`) and `FfmpegMedia.mergeClips`: the track loops if it is short and fades out over the last second. The tracks live in storage, not in git ([0026](0026-music-library-in-storage.md)). Until tracks are bought (open question O10), the library is empty and merges keep Veo's audio with a 0.5 s crossfade.

## Revisit when
Veo's audio stays smooth across the join in 10 calibration videos.
