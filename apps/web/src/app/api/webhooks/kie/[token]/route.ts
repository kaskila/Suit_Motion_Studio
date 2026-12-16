/**
 * KIE calls this when a task finishes (docs/decisions/0004). The token in the
 * address names the step; the body is not trusted and only makes the job
 * check KIE now instead of at its next poll.
 */
import { handleKieCallback } from '@sms/pipeline';
import { pipelineDeps, services } from '@/server/services';

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[\w-]{16,128}$/.test(token)) return Response.json({ status: 'unknown_token' }, { status: 404 });
  const body: unknown = await request.json().catch(() => null);
  try {
    const status = await handleKieCallback(await pipelineDeps(), token, body);
    return Response.json({ status }, { status: status === 'unknown_token' ? 404 : 200 });
  } catch (e) {
    services().log.error('KIE callback failed', { error: String(e) });
    // KIE retries on errors; polling still finishes the step if it gives up.
    return Response.json({ status: 'error' }, { status: 500 });
  }
}
