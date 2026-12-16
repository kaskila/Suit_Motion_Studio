import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DiskFakeFileStore, fakeKeyFromUrl } from '../src/fake';

describe('DiskFakeFileStore', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sms-fake-files-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('shares files between two stores on the same folder (web app and worker)', async () => {
    const web = new DiskFakeFileStore(dir);
    const worker = new DiskFakeFileStore(dir);
    await web.put('brands/b/jobs/j/source.png', new Uint8Array([1, 2, 3]), 'image/png');

    expect([...(await worker.get('brands/b/jobs/j/source.png'))]).toEqual([1, 2, 3]);
    expect(await worker.mimeOf('brands/b/jobs/j/source.png')).toBe('image/png');

    // The worker hands a signed link to (fake) KIE, and copies outputs by link.
    const url = await web.signedUrl('brands/b/jobs/j/source.png', 60);
    expect(fakeKeyFromUrl(url)).toBe('brands/b/jobs/j/source.png');
    await worker.putFromUrl('brands/b/jobs/j/copy.png', url);
    expect([...(await web.get('brands/b/jobs/j/copy.png'))]).toEqual([1, 2, 3]);
  });

  it('refuses keys that leave the folder', async () => {
    const files = new DiskFakeFileStore(dir);
    await expect(files.put('../escape.txt', new Uint8Array([1]), 'text/plain')).rejects.toThrow(/outside/);
  });

  it('deletes from disk too', async () => {
    const a = new DiskFakeFileStore(dir);
    await a.put('x.txt', new Uint8Array([1]), 'text/plain');
    await a.delete('x.txt');
    await expect(new DiskFakeFileStore(dir).get('x.txt')).rejects.toThrow(/no such file/);
  });
});
