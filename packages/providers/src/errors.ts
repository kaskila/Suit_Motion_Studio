/**
 * One error type for every provider, so the pipeline can decide what to do
 * without knowing which vendor failed.
 */
export type ProviderErrorKind =
  /** 429 or the provider's own rate limit. */
  | 'rate_limited'
  /** 5xx, or the provider says it is busy or had an internal error. */
  | 'unavailable'
  /** No answer in time. The request may or may not have been received. */
  | 'timeout'
  /** The connection failed. The request may or may not have been received. */
  | 'network'
  /** 4xx validation error: our request was wrong. */
  | 'invalid_request'
  | 'unauthorized'
  /** The provider account is out of credit (KIE 402, OpenAI 429 insufficient_quota, Anthropic 400 low balance). */
  | 'insufficient_balance'
  /** The provider refused the content (safety filter). */
  | 'content_policy'
  /** The provider finished the task but it produced nothing usable. */
  | 'generation_failed'
  /** The answer did not have the shape we expected. */
  | 'bad_response';

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set([
  'rate_limited',
  'unavailable',
  'timeout',
  'network',
  'generation_failed',
  'bad_response',
]);

export class ProviderError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly provider: string,
    readonly kind: ProviderErrorKind,
    message: string,
    readonly details: {
      status?: number;
      /**
       * True when the request was sent but no answer came back, so the
       * provider may have accepted it. A task submit with this set must not
       * be sent again (docs/decisions/0005).
       */
      maybeAccepted?: boolean;
      raw?: unknown;
    } = {},
  ) {
    super(`${provider}: ${kind}: ${message}`);
    this.name = 'ProviderError';
    this.retryable = RETRYABLE.has(kind);
  }

  get maybeAccepted(): boolean {
    return this.details.maybeAccepted ?? false;
  }
}

export function isProviderError(e: unknown): e is ProviderError {
  return e instanceof ProviderError;
}

/** Words that providers use when a safety filter blocks a request. */
const CONTENT_POLICY_PATTERN =
  /content polic|safety|sensitive|prohibited|not allowed|violat|inappropriate|nsfw|moderation/i;

export function looksLikeContentPolicy(message: string | undefined | null): boolean {
  return !!message && CONTENT_POLICY_PATTERN.test(message);
}
