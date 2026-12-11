export type ErrorCode =
  | 'INVALID_INPUT'
  | 'MCP_UNAUTHORIZED'
  | 'POLICY_BLOCKED'
  | 'WORK_STALE'
  | 'CONFLICT'
  | 'MCP_RATE_LIMITED'
  | 'UPSTREAM_UNAUTHORIZED'
  | 'UPSTREAM_FORBIDDEN'
  | 'UPSTREAM_NOT_FOUND'
  | 'UPSTREAM_RATE_LIMITED'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_UNAVAILABLE'
  | 'UPSTREAM_INVALID_RESPONSE'
  | 'UPSTREAM_CONFLICT'
  | 'UPSTREAM_REJECTED'
  | 'CHAT_API_NOT_CONFIGURED'
  | 'CONTEXT_STALE';

export class SafeError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly retryable: boolean,
    public readonly status?: number,
    public readonly requiredScope?: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'SafeError';
  }
  /** Field identifiers Agendor reported as required and empty (never customer text). */
  requiredFields?: string[];
}

export class BudgetDeferredError extends SafeError {
  constructor(public readonly retryAt?: number) {
    super(
      'UPSTREAM_RATE_LIMITED',
      'Shared request budget reached. Retry later.',
      true,
      429,
      undefined,
      retryAt === undefined ? undefined : Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)),
    );
  }
}

/**
 * Durable Object state guards throw plain `Error(CODE)` so the code survives the RPC boundary.
 * These are decisions, not outages: reporting them as a retryable 503 makes clients retry a request
 * that can never succeed, or hides a busy customer behind an availability error.
 */
const STATE_ERRORS: Record<string, () => SafeError> = {
  WORK_BUSY: () =>
    new SafeError('CONFLICT', 'Another operation holds this customer. Retry after it finishes.', true, 409),
  IDEMPOTENCY_CONFLICT: () =>
    new SafeError('CONFLICT', 'requestId already belongs to another payload or actor.', false, 409),
  AUTHORIZATION_EXPIRED: () => new SafeError('WORK_STALE', 'Authorization expired. Start a new request.', false, 409),
};

export function safeError(error: unknown): SafeError {
  if (error instanceof SafeError) return error;
  const code = error instanceof Error ? /^(?:Error: )?([A-Z_]+)$/.exec(error.message.trim())?.[1] : undefined;
  const known = code === undefined ? undefined : STATE_ERRORS[code];
  return known ? known() : new SafeError('UPSTREAM_UNAVAILABLE', 'Service temporarily unavailable.', true, 503);
}

export function errorData(error: unknown) {
  const safe = safeError(error);
  return {
    code: safe.code,
    message: safe.message,
    retryable: safe.retryable,
    ...(safe.status === undefined ? {} : { status: safe.status }),
    ...(safe.requiredScope === undefined ? {} : { requiredScope: safe.requiredScope }),
    ...(safe.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: safe.retryAfterSeconds }),
  };
}
