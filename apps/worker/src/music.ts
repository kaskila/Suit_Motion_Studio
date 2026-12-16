/**
 * The licensed music library, kept in storage (docs/decisions/0008, 0026).
 *
 *   library/music/manifest.json   the list of tracks
 *   library/music/<file>          the audio files
 *
 * Tracks are never in the git repository: licences rarely allow publishing them.
 * Add one with `pnpm job music add <file> --title ... --types corporate,wedding`.
 */
import { createHash } from 'node:crypto';
import type { MusicLibrary, MusicTrack } from '@sms/pipeline';
import type { FileStore } from '@sms/providers';
import { z } from 'zod';

export const MUSIC_PREFIX = 'library/music/';
export const MANIFEST_KEY = `${MUSIC_PREFIX}manifest.json`;

export const ManifestTrack = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  /** File name under library/music/. */
  file: z.string().regex(/^[\w.-]+$/),
  /** Suit types this track suits. Empty means any. */
  suitTypes: z.array(z.string()).default([]),
  /** Where the licence comes from, for the record. */
  licence: z.string().default(''),
});
export type ManifestTrack = z.infer<typeof ManifestTrack>;

export const Manifest = z.object({ tracks: z.array(ManifestTrack).default([]) });
export type Manifest = z.infer<typeof Manifest>;

/** Stable choice: the same job always gets the same track. */
export function pickTrack(tracks: ManifestTrack[], suitType: string, seed: string): ManifestTrack | null {
  const matching = tracks.filter((t) => t.suitTypes.includes(suitType));
  const pool = matching.length > 0 ? matching : tracks.filter((t) => t.suitTypes.length === 0);
  const candidates = pool.length > 0 ? pool : tracks;
  if (candidates.length === 0) return null;
  const n = createHash('sha256').update(seed).digest().readUInt32BE(0);
  return candidates[n % candidates.length]!;
}

export class StoredMusicLibrary implements MusicLibrary {
  private cache: { at: number; manifest: Manifest } | null = null;

  constructor(
    private readonly files: FileStore,
    private readonly cacheMs = 5 * 60_000,
  ) {}

  async manifest(): Promise<Manifest> {
    if (this.cache && Date.now() - this.cache.at < this.cacheMs) return this.cache.manifest;
    let manifest: Manifest;
    try {
      const raw = await this.files.get(MANIFEST_KEY);
      manifest = Manifest.parse(JSON.parse(new TextDecoder().decode(raw)));
    } catch (e) {
      if (!isMissing(e)) throw e;
      manifest = { tracks: [] };
    }
    this.cache = { at: Date.now(), manifest };
    return manifest;
  }

  async pick(suitType: string, seed: string): Promise<MusicTrack | null> {
    const track = pickTrack((await this.manifest()).tracks, suitType, seed);
    if (!track) return null;
    const bytes = await this.files.get(MUSIC_PREFIX + track.file);
    return { id: track.id, title: track.title, bytes };
  }

  /** Upload a track and add it to the manifest (replacing one with the same id). */
  async add(track: ManifestTrack, bytes: Uint8Array, mime: string): Promise<Manifest> {
    await this.files.put(MUSIC_PREFIX + track.file, bytes, mime);
    this.cache = null;
    const current = await this.manifest();
    const next: Manifest = { tracks: [...current.tracks.filter((t) => t.id !== track.id), track] };
    await this.files.put(
      MANIFEST_KEY,
      new TextEncoder().encode(JSON.stringify(next, null, 2)),
      'application/json',
    );
    this.cache = { at: Date.now(), manifest: next };
    return next;
  }
}

/** A missing key: both R2FileStore and FakeFileStore say "no such file". */
function isMissing(e: unknown): boolean {
  return e instanceof Error && /no such file/i.test(e.message);
}
