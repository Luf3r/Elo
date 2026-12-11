import type { BudgetGate } from '../../agendor/ports';
import { TENANT_ACCOUNT_KEY } from '../../app/config/tenant';
import type { Env } from '../../env';
import { BudgetDeferredError, SafeError } from '../../shared/errors';
import type { BudgetTicket } from '../types';

export { BudgetDeferredError, type BudgetGate };
export const BUDGET_WINDOW_MS = 10_000;
export const BUDGET_MAX_RESERVATIONS = 4;
/** Account routing is server-owned; no request argument can select another bucket. */
export function accountState(env: Pick<Env, 'AUTOMATION_STATE'>) {
  if (!env.AUTOMATION_STATE)
    throw new SafeError('UPSTREAM_UNAVAILABLE', 'Shared request budget unavailable.', true, 503);
  return env.AUTOMATION_STATE.getByName(TENANT_ACCOUNT_KEY);
}
export function createBudgetGate(env: Partial<Pick<Env, 'AUTOMATION_STATE'>>, product: 'crm' | 'chat'): BudgetGate {
  return async () => {
    let ticket: BudgetTicket;
    try {
      ticket = await accountState(env as Pick<Env, 'AUTOMATION_STATE'>).takeBudget(product, Date.now());
    } catch {
      throw new SafeError('UPSTREAM_UNAVAILABLE', 'Shared request budget unavailable.', true, 503);
    }
    if (!ticket.allowed) throw new BudgetDeferredError(ticket.retryAt);
  };
}
/** Longest an interactive MCP read waits for shared credit: one full budget window. */
export const INTERACTIVE_BUDGET_MAX_WAIT_MS = BUDGET_WINDOW_MS;
/**
 * Direct writes wait less: the wait happens after the executor claims the send,
 * whose read-only recovery deadline is 30 s. 5 s wait + 10 s write + 10 s read-back
 * stays inside it.
 */
export const DIRECT_WRITE_BUDGET_MAX_WAIT_MS = 5_000;
const MAX_WAIT_ATTEMPTS = 4;
const MIN_WAIT_MS = 50;

export interface WaitingBudgetGateOptions {
  maxWaitMs?: number;
  signal?: AbortSignal;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function sleepUnlessCancelled(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancelled = () => new SafeError('UPSTREAM_UNAVAILABLE', 'Request cancelled.', false);
    if (signal?.aborted) {
      reject(cancelled());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Waits for shared credit instead of failing at once, while the server-provided
 * retryAt fits within maxWaitMs. Interactive tools issue bursts of parallel calls;
 * a short bounded wait turns most of them into successes without raising the budget.
 * Rejected attempts consume no reservation, so retrying at retryAt is safe.
 * The gate either reserves credit or throws BudgetDeferredError: cancellation while
 * waiting rethrows the last deferral, so callers keep treating it as "never sent".
 */
export function createWaitingBudgetGate(gate: BudgetGate, options: WaitingBudgetGateOptions = {}): BudgetGate {
  const maxWaitMs = options.maxWaitMs ?? INTERACTIVE_BUDGET_MAX_WAIT_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? sleepUnlessCancelled;
  return async () => {
    const deadline = now() + maxWaitMs;
    for (let attempt = 0; ; attempt++) {
      try {
        await gate();
        return;
      } catch (error) {
        if (!(error instanceof BudgetDeferredError) || error.retryAt === undefined || attempt >= MAX_WAIT_ATTEMPTS)
          throw error;
        const current = now();
        const waitMs = Math.max(MIN_WAIT_MS, error.retryAt - current);
        if (current + waitMs > deadline || options.signal?.aborted) throw error;
        try {
          await sleep(waitMs, options.signal);
        } catch {
          throw error;
        }
      }
    }
  };
}
/** Reservation is irrevocable, including when transport cancellation follows it. */
export function takeBudget(storage: DurableObjectStorage, product: 'crm' | 'chat', now: number): BudgetTicket {
  if (!['crm', 'chat'].includes(product) || !Number.isSafeInteger(now) || now < 0) throw Error('INVALID_BUDGET_INPUT');
  return storage.transactionSync(() => {
    const sql = storage.sql;
    const previous = sql
      .exec<{ last_now: number }>('SELECT last_now FROM budget_clock WHERE product = ?', product)
      .toArray()[0];
    now = Math.max(now, previous?.last_now ?? 0);
    sql.exec(
      'INSERT INTO budget_clock VALUES (?, ?) ON CONFLICT(product) DO UPDATE SET last_now = excluded.last_now',
      product,
      now,
    );
    sql.exec('DELETE FROM budget WHERE product = ? AND reserved_at <= ?', product, now - BUDGET_WINDOW_MS);
    const rows = sql
      .exec<{ reserved_at: number }>('SELECT reserved_at FROM budget WHERE product = ? ORDER BY reserved_at', product)
      .toArray();
    if (rows.length >= BUDGET_MAX_RESERVATIONS)
      return { allowed: false, retryAt: rows[0]!.reserved_at + BUDGET_WINDOW_MS };
    const reservationId = crypto.randomUUID();
    sql.exec('INSERT INTO budget VALUES (?, ?, ?)', reservationId, product, now);
    return { allowed: true, reservationId };
  });
}
