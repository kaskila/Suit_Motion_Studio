# 0026 · The music library lives in storage, not in git

- **Status:** Implemented (no tracks yet: open question O10)
- **Date:** 2026-12-16
- **Phase:** 1

## Context
[0008](0008-single-music-track.md) puts one licensed track under each video. The docs first placed the tracks in `packages/prompts/music/`. The repository is public, and music licences almost never allow publishing the files.

## Decision
Keep tracks and their list in the file store (R2), under `library/music/`:
- `manifest.json`: each track's id, title, file, suit types and licence note
- the audio files

Add tracks with `pnpm job music add <file> --id ... --title ... --types corporate,wedding --licence "..."`.

## Why
- The files stay private and out of git history.
- A track can be added or removed without a deploy.
- Environments can differ: `sms-dev` can hold test tones while production holds the bought pack.

## How it works
- The merge step asks the library for a track for the job's suit type. Tracks tagged with that type are preferred. If there are none, tracks tagged with no type are used, and failing those, any track.
- The choice is a hash of the job ID, so a merge that runs again picks the same track.
- The manifest is cached for 5 minutes in each worker.
- An empty library (or no manifest) is not an error. The merge keeps the clips' own audio with a crossfade and logs a warning ([0025](0025-worker-queue-cli.md)).

## How it was implemented
- `apps/worker/src/music.ts`: `StoredMusicLibrary` (`pick`, `add`, `manifest`), `pickTrack`, and the zod `Manifest`.
- The CLI commands `music add` and `music list` are in `apps/worker/src/cli.ts`.
- Tests: `apps/worker/test/music.test.ts`.
- `docs/02-pipeline.md` now points here instead of `packages/prompts/music/`.

## Revisit when
Stores want to choose or upload their own music.
