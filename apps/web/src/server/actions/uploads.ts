'use server';

import { UPLOAD } from '@sms/config';
import { services } from '../services';
import { currentUser } from '../session';
import { isUploadMime, localUploadPath, newUploadKey } from '../uploads';

export type UploadTicket = { key: string; url: string } | { error: string };

/** A link the signed-in user's browser can upload one suit photo to. */
export async function requestUpload(mime: string, bytes: number): Promise<UploadTicket> {
  const user = await currentUser();
  if (!user) return { error: 'Sign in again, then retry.' };
  if (!isUploadMime(mime)) return { error: 'The photo must be a JPEG, PNG or WebP image.' };
  if (!Number.isFinite(bytes) || bytes <= 0) return { error: 'Choose a suit photo to upload.' };
  if (bytes > UPLOAD.maxBytes) {
    return { error: `The photo is too large: the limit is ${UPLOAD.maxBytes / 1024 / 1024} MB.` };
  }
  const key = newUploadKey(user.id, mime);
  const { files, localFiles } = services();
  const url = localFiles
    ? localUploadPath(key)
    : await files.signedUploadUrl(key, mime, UPLOAD.linkTtlSeconds);
  return { key, url };
}
