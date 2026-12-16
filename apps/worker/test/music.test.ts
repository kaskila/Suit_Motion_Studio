import { describe, expect, it } from 'vitest';
import { FakeFileStore } from '@sms/providers';
import { MANIFEST_KEY, StoredMusicLibrary, pickTrack, type ManifestTrack } from '../src/music';

const track = (id: string, suitTypes: string[] = []): ManifestTrack => ({
  id,
  title: id,
  file: `${id}.mp3`,
  suitTypes,
  licence: 'test',
});

describe('pickTrack', () => {
  const tracks = [
    track('wed-a', ['wedding']),
    track('wed-b', ['wedding']),
    track('any-a'),
    track('corp', ['corporate']),
  ];

  it('prefers tracks for the suit type, and is stable per seed', () => {
    const a = pickTrack(tracks, 'wedding', 'job-1');
    expect(['wed-a', 'wed-b']).toContain(a!.id);
    expect(pickTrack(tracks, 'wedding', 'job-1')).toEqual(a);
    const picks = new Set(Array.from({ length: 40 }, (_, i) => pickTrack(tracks, 'wedding', `job-${i}`)!.id));
    expect(picks).toEqual(new Set(['wed-a', 'wed-b']));
  });

  it('falls back to tracks for any type, then to every track', () => {
    expect(pickTrack(tracks, 'casual_blazer', 'x')!.id).toBe('any-a');
    expect(pickTrack([track('corp', ['corporate'])], 'wedding', 'x')!.id).toBe('corp');
    expect(pickTrack([], 'wedding', 'x')).toBeNull();
  });
});

describe('StoredMusicLibrary', () => {
  it('is empty without a manifest', async () => {
    const lib = new StoredMusicLibrary(new FakeFileStore());
    expect(await lib.pick('wedding', 'job')).toBeNull();
  });

  it('adds tracks to storage and picks them', async () => {
    const files = new FakeFileStore();
    const lib = new StoredMusicLibrary(files);
    await lib.add(track('navy', ['corporate']), new Uint8Array([1, 2, 3]), 'audio/mpeg');
    await lib.add(track('navy', ['corporate', 'wedding']), new Uint8Array([4, 5]), 'audio/mpeg');

    const manifest = JSON.parse(new TextDecoder().decode(await files.get(MANIFEST_KEY)));
    expect(manifest.tracks).toHaveLength(1);
    const fresh = new StoredMusicLibrary(files);
    expect(await fresh.pick('wedding', 'job')).toEqual({
      id: 'navy',
      title: 'navy',
      bytes: new Uint8Array([4, 5]),
    });
  });
});
