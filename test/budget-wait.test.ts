import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWaitingBudgetGate, INTERACTIVE_BUDGET_MAX_WAIT_MS } from '../src/automation/state/budget';
import { BudgetDeferredError, SafeError } from '../src/shared/errors';
import { callTool } from './mcp-helper';
import { budgetMock, testEnv } from './helpers';
import { readToolJson } from './helpers/json';

afterEach(() => vi.unstubAllGlobals());

function fakeClock() {
  let now = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => now,
    sleeps,
    sleep: vi.fn(async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    }),
  };
}

describe('createWaitingBudgetGate', () => {
  it('waits until retryAt and retries when the shared budget is exhausted', async () => {
    const clock = fakeClock();
    const gate = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new BudgetDeferredError(clock.now() + 3_000))
      .mockResolvedValueOnce(undefined);
    await createWaitingBudgetGate(gate, clock)();
    expect(gate).toHaveBeenCalledTimes(2);
    expect(clock.sleeps).toEqual([3_000]);
  });

  it('fails at once when retryAt is beyond the wait window', async () => {
    const clock = fakeClock();
    const deferred = new BudgetDeferredError(clock.now() + INTERACTIVE_BUDGET_MAX_WAIT_MS + 1);
    const gate = vi.fn<() => Promise<void>>().mockRejectedValue(deferred);
    await expect(createWaitingBudgetGate(gate, clock)()).rejects.toBe(deferred);
    expect(clock.sleep).not.toHaveBeenCalled();
  });

  it('stops waiting once the total wait would exceed maxWaitMs', async () => {
    const clock = fakeClock();
    const gate = vi.fn(async () => {
      throw new BudgetDeferredError(clock.now() + 6_000);
    });
    await expect(createWaitingBudgetGate(gate, { ...clock, maxWaitMs: 10_000 })()).rejects.toBeInstanceOf(
      BudgetDeferredError,
    );
    expect(clock.sleeps).toEqual([6_000]);
    expect(gate).toHaveBeenCalledTimes(2);
  });

  it('bounds attempts when retryAt is already due and never sleeps for less than a floor', async () => {
    const clock = fakeClock();
    const gate = vi.fn(async () => {
      throw new BudgetDeferredError(clock.now() - 1);
    });
    await expect(createWaitingBudgetGate(gate, clock)()).rejects.toBeInstanceOf(BudgetDeferredError);
    expect(gate).toHaveBeenCalledTimes(5);
    expect(clock.sleeps.every((ms) => ms >= 50)).toBe(true);
  });

  it('rethrows other errors without waiting', async () => {
    const clock = fakeClock();
    const unavailable = new SafeError('UPSTREAM_UNAVAILABLE', 'Shared request budget unavailable.', true, 503);
    const gate = vi.fn<() => Promise<void>>().mockRejectedValue(unavailable);
    await expect(createWaitingBudgetGate(gate, clock)()).rejects.toBe(unavailable);
    expect(clock.sleep).not.toHaveBeenCalled();
  });

  it('stops waiting on cancellation and rethrows the deferral, so callers know nothing was sent', async () => {
    const controller = new AbortController();
    const deferred = new BudgetDeferredError(Date.now() + 5_000);
    const gate = vi.fn<() => Promise<void>>().mockRejectedValue(deferred);
    const pending = createWaitingBudgetGate(gate, { signal: controller.signal })();
    controller.abort();
    await expect(pending).rejects.toBe(deferred);
    expect(gate).toHaveBeenCalledTimes(1);
  });

  it('does not wait at all when the request is already cancelled', async () => {
    const clock = fakeClock();
    const controller = new AbortController();
    controller.abort();
    const deferred = new BudgetDeferredError(clock.now() + 1_000);
    const gate = vi.fn<() => Promise<void>>().mockRejectedValue(deferred);
    await expect(createWaitingBudgetGate(gate, { ...clock, signal: controller.signal })()).rejects.toBe(deferred);
    expect(clock.sleep).not.toHaveBeenCalled();
  });
});

describe('interactive MCP reads', () => {
  it('wait briefly for shared CRM credit instead of returning 429', async () => {
    const env = testEnv();
    budgetMock(env)
      .mockResolvedValueOnce({ allowed: false, retryAt: Date.now() + 20 })
      .mockResolvedValue({ allowed: true, reservationId: 'synthetic' });
    const fetch = vi.fn(async () => Response.json({ data: [] }));
    vi.stubGlobal('fetch', fetch);
    const { data } = await callTool('crm_search_people', {}, env);
    expect(data.result?.isError).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('wait briefly for shared Chat credit instead of returning 429', async () => {
    const env = testEnv({ AGENDOR_CHAT_TOKEN: 'chat-token', AGENDOR_CHAT_ACCOUNT_ID: '123' });
    budgetMock(env)
      .mockResolvedValueOnce({ allowed: false, retryAt: Date.now() + 20 })
      .mockResolvedValue({ allowed: true, reservationId: 'synthetic' });
    const fetch = vi.fn(async () => Response.json({ id: 200, inbox_id: 3296, messages: [] }));
    vi.stubGlobal('fetch', fetch);
    const { data } = await callTool('chat_get_conversation', { conversationId: 200 }, env, ['chat:read']);
    expect(readToolJson<Record<string, unknown>>(data)).not.toHaveProperty('error');
    expect(fetch).toHaveBeenCalled();
  });
});

describe('direct CRM writes', () => {
  const dealFetch = () =>
    vi.fn(async (request: Request) => {
      expect(new URL(request.url).pathname).toBe('/v3/deals/42');
      return Response.json({ data: { id: 42, title: 'Renewal' } });
    });

  it('wait briefly for shared credit before sending instead of queueing', async () => {
    const env = testEnv();
    budgetMock(env)
      .mockResolvedValueOnce({ allowed: false, retryAt: Date.now() + 20 })
      .mockResolvedValue({ allowed: true, reservationId: 'synthetic' });
    const fetch = dealFetch();
    vi.stubGlobal('fetch', fetch);
    const { data } = await callTool('crm_update_deal', { id: 42, patch: { title: 'Renewal' } }, env, ['crm:write']);
    expect(data.result?.isError).not.toBe(true);
    expect(readToolJson(data)).toMatchObject({ id: 42, updatedFields: ['title'], state: 'applied' });
    expect(fetch.mock.calls.filter(([request]) => request.method === 'PUT')).toHaveLength(1);
  });

  it('report a legacy update queued by the budget as queued, not as a failure to repeat', async () => {
    const env = testEnv();
    budgetMock(env).mockResolvedValue({ allowed: false, retryAt: Date.now() + 60_000 });
    const fetch = dealFetch();
    vi.stubGlobal('fetch', fetch);
    const { data } = await callTool('crm_update_deal', { id: 42, patch: { title: 'Renewal' } }, env, ['crm:write']);
    expect(data.result?.isError).not.toBe(true);
    expect(readToolJson(data)).toMatchObject({
      id: 42,
      updatedFields: ['title'],
      state: 'queued',
      operationId: expect.any(String) as string,
    });
    expect(fetch.mock.calls.filter(([request]) => request.method === 'PUT')).toHaveLength(0);
  });
});
