/**
 * Suit photos go from the browser straight to storage, because Vercel refuses
 * request bodies over about 4.5 MB (docs/decisions/0032). The browser asks for
 * a link, PUTs the file to it, then starts the job with the file's key. The
 * job reads the file back, checks it and copies it under the job.
 */
import { randomUUID } from 'node:crypto';
import { UPLOAD } from '@sms/config';

export type UploadMime = (typeof UPLOAD.allowedMime)[number];

const EXT: Record<UploadMime, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function isUploadMime(mime: string): mime is UploadMime {
  return (UPLOAD.allowedMime as readonly string[]).includes(mime);
}

/** A new key for one upload, under the uploader's own folder. */
export function newUploadKey(userId: string, mime: UploadMime): string {
  return `${UPLOAD.prefix}${userId}/${randomUUID()}.${EXT[mime]}`;
}

/** True when `key` is an upload key that belongs to `userId`. */
export function isUploadKeyOf(key: string, userId: string): boolean {
  const own = `${UPLOAD.prefix}${userId}/`;
  return key.startsWith(own) && /^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(key.slice(own.length));
}

/** The image type the bytes really are, whatever the browser said. */
export function sniffImage(bytes: Uint8Array): UploadMime | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The address the browser PUTs the photo to in fake mode, instead of R2. */
export function localUploadPath(key: string): string {
  return `/api/uploads/${key.slice(UPLOAD.prefix.length)}`;
}
