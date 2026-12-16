import { describe, expect, it } from 'vitest';
import { isUploadKeyOf, localUploadPath, newUploadKey, sniffImage } from '../src/server/uploads';

const USER = '11111111-2222-3333-4444-555555555555';

describe('upload keys', () => {
  it('belong to the user who asked for them', () => {
    const key = newUploadKey(USER, 'image/webp');
    expect(key).toMatch(/^uploads\/11111111-2222-3333-4444-555555555555\/[0-9a-f-]{36}\.webp$/);
    expect(isUploadKeyOf(key, USER)).toBe(true);
    expect(isUploadKeyOf(key, 'someone-else')).toBe(false);
    expect(isUploadKeyOf(`uploads/${USER}/../brands/x.png`, USER)).toBe(false);
    expect(isUploadKeyOf(`uploads/${USER}/a/b.png`, USER)).toBe(false);
    expect(localUploadPath(key)).toBe(`/api/${key}`);
  });
});

describe('sniffImage', () => {
  it('reads the type from the bytes', () => {
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');
    expect(sniffImage(webp)).toBe('image/webp');
    expect(sniffImage(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });
});
