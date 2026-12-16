/**
 * Serves one file to someone allowed to see it. Owners see their brand's files
 * only; admins see all. R2 files are not streamed through the app: the browser
 * is sent to a signed link that expires (docs/decisions/0012).
 */
import { SIGNED_URL_TTL_SECONDS } from '@sms/config';
import { forBrand, getAsset } from '@sms/db';
import { services } from '@/server/services';
import { currentUser } from '@/server/session';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response('Sign in first', { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Not found', { status: 404 });

  const { db, files, localFiles } = services();
  const asset =
    user.role === 'admin'
      ? await getAsset(db, id)
      : user.brandId
        ? await forBrand(db, user.brandId).assets.get(id)
        : null;
  if (!asset || asset.deletedAt) return new Response('Not found', { status: 404 });

  if (localFiles) {
    const body = await localFiles.get(asset.storageKey);
    return new Response(new Blob([new Uint8Array(body)]), {
      headers: { 'content-type': asset.mime, 'cache-control': 'private, max-age=300' },
    });
  }
  const url = await files.signedUrl(asset.storageKey, SIGNED_URL_TTL_SECONDS.view);
  return Response.redirect(url, 302);
}
