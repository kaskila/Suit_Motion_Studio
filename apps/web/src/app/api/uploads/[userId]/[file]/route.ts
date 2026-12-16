/**
 * Fake mode only: stands in for R2's signed upload link, so the browser can
 * upload the same way it does in production (docs/decisions/0032). With real
 * storage this route answers 404.
 */
import { UPLOAD } from '@sms/config';
import { services } from '@/server/services';
import { currentUser } from '@/server/session';
import { isUploadKeyOf, isUploadMime } from '@/server/uploads';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ userId: string; file: string }> },
) {
  const { localFiles } = services();
  if (!localFiles) return new Response('Not found', { status: 404 });
  const user = await currentUser();
  if (!user) return new Response('Sign in first', { status: 401 });

  const { userId, file } = await params;
  const key = `${UPLOAD.prefix}${userId}/${file}`;
  if (!isUploadKeyOf(key, user.id)) return new Response('Not your upload', { status: 403 });
  const mime = request.headers.get('content-type') ?? '';
  if (!isUploadMime(mime)) return new Response('Unsupported type', { status: 415 });

  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength === 0 || body.byteLength > UPLOAD.maxBytes) {
    return new Response('Bad size', { status: 413 });
  }
  await localFiles.put(key, body, mime);
  return new Response(null, { status: 200 });
}
