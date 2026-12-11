import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInDurableObject } from 'cloudflare:test';
import { budgetMock, testEnv } from './helpers';
import { executeDirectCommand } from '../src/automation/direct';
import { retryDirectOperation } from '../src/automation/direct-retry';
import { accountState } from '../src/automation/state/budget';
import type { Env } from '../src/env';

const actor = {
  userId: 'operator',
  clientId: 'direct-client',
  scopes: ['crm:create'],
  expiresAt: Date.now() + 600_000,
};
const parent = { kind: 'organization' as const, id: 11 };
const input = { requestId: 'proposal-1582', parent, record: { title: 'Proposal 1582' } };

afterEach(() => vi.unstubAllGlobals());

/** The shared budget is covered elsewhere; here every request has credit. */
function budgetedEnv() {
  const env = testEnv();
  budgetMock(env).mockResolvedValue({ allowed: true, reservationId: 'test' });
  return env;
}

/** Agendor double: POSTs answer 429 until `accept` is set; `existing` deals are listed under the parent. */
function agendor(existing: { id: number; title: string }[] = []) {
  const state = { accept: false, posts: 0, listings: 0 };
  const fetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (request.method === 'POST') {
      state.posts++;
      if (!state.accept) return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
      return Response.json({ data: { id: 777, title: 'Proposal 1582', organization: { id: 11 } } });
    }
    if (url.pathname.endsWith('/deals/777'))
      return Response.json({ data: { id: 777, title: 'Proposal 1582', organization: { id: 11 } } });
    if (url.pathname.endsWith('/deals')) {
      state.listings++;
      return Response.json({ data: existing, links: { next: null } });
    }
    return Response.json({ data: { id: 11, name: 'Synthetic Organization' } });
  });
  vi.stubGlobal('fetch', fetch);
  return { state, fetch };
}

/** Leave the operation as a release before 0.6.2 left it: attempts exhausted, without the never-sent mark. */
async function exhaust(env: Env, operationId: string, options: { legacy: boolean }) {
  await runInDurableObject(env.AUTOMATION_STATE.get(accountState(env).id), (_instance, ctx) => {
    const row = ctx.storage.sql
      .exec<{ command_key: string; data: string }>(
        'SELECT command_key, data FROM execution_commands WHERE operation_id = ?',
        operationId,
      )
      .one();
    const ledger = JSON.parse(row.data) as Record<string, unknown>;
    ledger.state = 'review';
    ledger.attempts = 5;
    ledger.receipt = { ...(ledger.receipt as object), state: 'review' };
    if (options.legacy) delete ledger.neverSent;
    else ledger.neverSent = true;
    ctx.storage.sql.exec(
      'UPDATE execution_commands SET data = ?, next_attempt_at = ? WHERE command_key = ?',
      JSON.stringify(ledger),
      Date.now() - 1000,
      row.command_key,
    );
  });
  await accountState(env).setOperationStatus(operationId, {
    operationId,
    state: 'review',
    receipts: [],
    pendingReasons: ['ATTEMPTS_EXHAUSTED'],
  });
  await accountState(env).completeDirectOperation(operationId);
}

describe('crm_retry_operation', () => {
  it('resends an old exhausted deal when the CRM listing proves no earlier attempt created it', async () => {
    const { state } = agendor([{ id: 500, title: 'Another proposal' }]);
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_deal', input);
    expect(queued.state).toBe('queued');
    await exhaust(env, queued.operationId, { legacy: true });
    // Repeating the request returns the stuck operation, as before.
    await expect(executeDirectCommand(env, actor, 'crm_create_deal', input)).resolves.toMatchObject({
      state: 'review',
      operationId: queued.operationId,
    });
    state.accept = true;
    const posts = state.posts;
    const retried = await retryDirectOperation(env, actor, { operationId: queued.operationId });
    expect(retried).toMatchObject({
      operationId: queued.operationId,
      state: 'applied',
      retried: true,
      evidence: 'no_effect_found',
    });
    expect(retried.receipts[0]?.crmRef).toEqual({ kind: 'deal', id: 777 });
    expect(state.listings).toBe(1);
    expect(state.posts).toBe(posts + 1);
    // The same requestId now answers with the applied operation and sends nothing.
    await expect(executeDirectCommand(env, actor, 'crm_create_deal', input)).resolves.toMatchObject({
      state: 'applied',
      operationId: queued.operationId,
    });
    expect(state.posts).toBe(posts + 1);
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const audit = await accountState(env).listAudit({ limit: 100 }, actor);
    expect(audit.entries.map((e) => e.action)).toContain('operation_retried');
  });

  it('keeps the operation in review when a deal with the same title may be an earlier attempt', async () => {
    const { state } = agendor([{ id: 640, title: '  proposal 1582 ' }]);
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_deal', input);
    await exhaust(env, queued.operationId, { legacy: true });
    state.accept = true;
    const posts = state.posts;
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).resolves.toMatchObject({
      state: 'review',
      retried: false,
      pendingReasons: ['UPSTREAM_EFFECT_POSSIBLE'],
      possibleEffects: [{ kind: 'deal', id: 640 }],
    });
    expect(state.posts).toBe(posts);
    expect((await accountState(env).getOperation(queued.operationId))?.status.state).toBe('review');
  });

  it('resends a command marked never sent without searching the CRM', async () => {
    const { state } = agendor();
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_deal', input);
    await exhaust(env, queued.operationId, { legacy: false });
    state.accept = true;
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).resolves.toMatchObject({
      state: 'applied',
      retried: true,
      evidence: 'never_sent',
    });
    expect(state.listings).toBe(0);
  });

  it('refuses another actor, a missing scope and a write the CRM may have received without proof', async () => {
    const { state } = agendor();
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_person', {
      requestId: 'person-1679',
      record: { name: 'Synthetic Contact' },
    });
    await exhaust(env, queued.operationId, { legacy: true });
    state.accept = true;
    const posts = state.posts;
    await expect(
      retryDirectOperation(env, { ...actor, clientId: 'other' }, { operationId: queued.operationId }),
    ).rejects.toThrow();
    await expect(
      retryDirectOperation(env, { ...actor, scopes: ['crm:enrich'] }, { operationId: queued.operationId }),
    ).rejects.toMatchObject({ requiredScope: 'crm:create' });
    // A person has no listing under a parent that could prove the absence of an earlier attempt.
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).resolves.toMatchObject({
      state: 'review',
      retried: false,
      pendingReasons: ['RETRY_REQUIRES_PROOF_OF_NO_EFFECT'],
    });
    expect(state.posts).toBe(posts);
  });
});
