'use client';

// Constants only: the package root also holds the server's settings reader.
import { UPLOAD } from '@sms/config/constants';
import { requestUpload } from '@/server/actions/uploads';

/**
 * Sends the form's suit photo straight to storage and swaps the file in the
 * form for its key, so the server action receives a small request
 * (docs/decisions/0032). Returns an error message, or null when done.
 */
export async function uploadPhotoField(form: FormData): Promise<string | null> {
  const file = form.get('photo');
  if (!(file instanceof File) || file.size === 0) return 'Choose a suit photo to upload.';
  if (!(UPLOAD.allowedMime as readonly string[]).includes(file.type)) {
    return 'The photo must be a JPEG, PNG or WebP image.';
  }
  if (file.size > UPLOAD.maxBytes) {
    return `The photo is too large: the limit is ${UPLOAD.maxBytes / 1024 / 1024} MB.`;
  }

  const ticket = await requestUpload(file.type, file.size);
  if ('error' in ticket) return ticket.error;
  let res: Response;
  try {
    res = await fetch(ticket.url, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
  } catch {
    return 'The photo could not be uploaded. Check the connection and try again.';
  }
  if (!res.ok) return 'The photo could not be uploaded. Please try again.';

  form.delete('photo');
  form.set('photoKey', ticket.key);
  return null;
}
