import { ProviderError, type ProviderErrorKind } from './errors';

export type FetchFn = typeof fetch;

export type HttpOptions = {
  provider: string;
  fetch?: FetchFn;
  timeoutMs?: number;
};

export type JsonResponse = { status: number; body: unknown };

/**
 * Providers say "out of money" with ordinary codes: OpenAI with 429
 * `insufficient_quota`, Anthropic with 400 "credit balance is too low".
 * Waiting or retrying does not help then.
 */
const OUT_OF_CREDIT =
  /insufficient_quota|credit_balance_exhausted|no credits remaining|insufficient (balance|credits)|credit balance is too low/i;

/** Map an HTTP status (and the body, for out-of-credit answers) to an error kind. */
export function kindForStatus(status: number, bodyText = ''): ProviderErrorKind {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 402) return 'insufficient_balance';
  if ((status === 400 || status === 429) && OUT_OF_CREDIT.test(bodyText)) return 'insufficient_balance';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  return 'invalid_request';
}

/**
 * Send a request and read a JSON body. Bodies are always objects passed
 * through JSON.stringify, never built from strings (docs/01-architecture.md).
 *
 * - No answer (timeout or network): ProviderError with `maybeAccepted: true`.
 * - Non-2xx: ProviderError with the matching kind.
 * - 2xx with a body that is not JSON: `bad_response`.
 */
export async function requestJson(
  url: string,
  init: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: unknown },
  opts: HttpOptions,
): Promise<JsonResponse> {
  const doFetch = opts.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: init.method,
      headers: {
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
    });
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    throw new ProviderError(opts.provider, timedOut ? 'timeout' : 'network', describe(e), {
      maybeAccepted: init.method === 'POST',
    });
  }

  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }

  if (!res.ok) {
    throw new ProviderError(
      opts.provider,
      kindForStatus(res.status, text),
      `HTTP ${res.status}: ${short(text)}`,
      {
        status: res.status,
        raw: body ?? short(text),
      },
    );
  }
  if (body === undefined) {
    throw new ProviderError(
      opts.provider,
      'bad_response',
      `HTTP ${res.status} with a body that is not JSON`,
      {
        status: res.status,
        raw: short(text),
      },
    );
  }
  return { status: res.status, body };
}

/** Download a file. Used to copy provider outputs into our own storage. */
export async function downloadBytes(
  url: string,
  opts: HttpOptions,
): Promise<{ bytes: Uint8Array; mime: string | null }> {
  const doFetch = opts.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 180_000) });
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    throw new ProviderError(opts.provider, timedOut ? 'timeout' : 'network', describe(e));
  }
  if (!res.ok) {
    throw new ProviderError(
      opts.provider,
      kindForStatus(res.status),
      `download failed with HTTP ${res.status}`,
      {
        status: res.status,
      },
    );
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { bytes, mime: res.headers.get('content-type') };
}

/**
 * Replace the query string of every URL inside a value. Signed links carry a
 * working signature, so stored request records keep only the path.
 */
export function redactUrls<T>(value: T): T {
  if (typeof value === 'string') {
    return (
      /^https?:\/\//.test(value) && value.includes('?')
        ? `${value.slice(0, value.indexOf('?'))}?<redacted>`
        : value
    ) as T;
  }
  if (Array.isArray(value)) return value.map((v) => redactUrls(v)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactUrls(v)])) as T;
  }
  return value;
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function short(text: string): string {
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}
