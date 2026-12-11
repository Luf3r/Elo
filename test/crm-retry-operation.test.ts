import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInDurableObject } from 'cloudflare:test';
import { budgetMock, testEnv } from './helpers';
import { executeDirectCommand } from '../src/automation/direct';
import { retryDirectOperation } from '../src/automation/direct-retry';
import { accountState } from '../src/automation/state/budget';
import { createAutomationService } from '../src/automation/service';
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

  it('points reconciliation of a direct write proven without effect to crm_retry_operation', async () => {
    const { state } = agendor([{ id: 500, title: 'Another proposal' }]);
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_deal', input);
    await exhaust(env, queued.operationId, { legacy: true });
    state.accept = true;
    const posts = state.posts;
    // The operator reconciles from another OAuth client of the same person, as ChatGPT did.
    const manager = createAutomationService(env, {
      ...actor,
      clientId: 'manager-client',
      scopes: ['automation:manage', 'chat:read', 'crm:read'],
    });
    const reconciled = await manager.reconcileOperation({ operationId: queued.operationId });
    expect(reconciled).toMatchObject({ state: 'review', reconciled: false });
    expect(reconciled.pendingReasons).toContain('RETRY_AVAILABLE');
    expect(state.posts).toBe(posts);
    expect((await accountState(env).getOperation(queued.operationId))?.status.state).toBe('review');
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).resolves.toMatchObject({
      state: 'applied',
      retried: true,
    });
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

  it('lets the same person retry from a reconnected OAuth client, but not another person', async () => {
    const { state } = agendor();
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_deal', input);
    await exhaust(env, queued.operationId, { legacy: true });
    state.accept = true;
    const posts = state.posts;
    await expect(
      retryDirectOperation(env, { ...actor, userId: 'someone-else' }, { operationId: queued.operationId }),
    ).rejects.toThrow();
    await expect(
      retryDirectOperation(env, { ...actor, scopes: ['crm:enrich'] }, { operationId: queued.operationId }),
    ).rejects.toMatchObject({ requiredScope: 'crm:create' });
    expect(state.posts).toBe(posts);
    // Reconnecting a connector registers a new OAuth client for the same person.
    const reconnected = { ...actor, clientId: 'reconnected-client' };
    await expect(
      createAutomationService(env, { ...reconnected, scopes: ['automation:read'] }).getOperation(queued.operationId),
    ).resolves.toMatchObject({ state: 'review' });
    await expect(retryDirectOperation(env, reconnected, { operationId: queued.operationId })).resolves.toMatchObject({
      state: 'applied',
      retried: true,
    });
    expect(state.posts).toBe(posts + 1);
    // The request now belongs to the client that finished it.
    await expect(executeDirectCommand(env, reconnected, 'crm_create_deal', input)).resolves.toMatchObject({
      state: 'applied',
      operationId: queued.operationId,
    });
  });

  it('resends an old organization only when no organization created since has its name or CNPJ', async () => {
    const record = { name: 'Synthetic Water', cnpj: '11.222.333/0001-81' };
    const created = { id: 90, name: 'Other Lab', cnpj: '11.222.333/0001-81' };
    const lists: Record<string, unknown[]> = { '/organizations': [created] };
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        const path = new URL(request.url).pathname;
        if (request.method === 'POST') {
          posts.push(path);
          if (posts.length === 1) return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
          return Response.json({ data: { id: 91, ...record } });
        }
        if (path.endsWith('/organizations/91')) return Response.json({ data: { id: 91, ...record } });
        const list = Object.entries(lists).find(([suffix]) => path.endsWith(suffix))?.[1];
        return Response.json({ data: list ?? [], links: { next: null } });
      }),
    );
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_organization', {
      requestId: 'org-1722',
      record,
    });
    await exhaust(env, queued.operationId, { legacy: true });
    // Same CNPJ under another name may be the earlier attempt: nothing is sent.
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).resolves.toMatchObject({
      retried: false,
      pendingReasons: ['UPSTREAM_EFFECT_POSSIBLE'],
      possibleEffects: [{ kind: 'organization', id: 90 }],
    });
    expect(posts).toHaveLength(1);
    lists['/organizations'] = [{ id: 92, name: 'Another', cnpj: '99.888.777/0001-66' }];
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).resolves.toMatchObject({
      state: 'applied',
      retried: true,
      evidence: 'no_effect_found',
    });
    expect(posts).toHaveLength(2);
  });

  it('reports a person with the same e-mail created since the operation', async () => {
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        if (request.method === 'POST') {
          posts.push(request.url);
          return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
        }
        return Response.json({
          data: [{ id: 70, name: 'Renamed', contact: { email: 'Contact@Example.com' } }],
          links: { next: null },
        });
      }),
    );
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_person', {
      requestId: 'person-1679',
      record: { name: 'Synthetic Contact', contact: { email: 'contact@example.com' } },
    });
    await exhaust(env, queued.operationId, { legacy: true });
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).resolves.toMatchObject({
      retried: false,
      pendingReasons: ['UPSTREAM_EFFECT_POSSIBLE'],
      possibleEffects: [{ kind: 'person', id: 70 }],
    });
    expect(posts).toHaveLength(1);
  });

  it('resends an old update only when the record was not changed since the operation', async () => {
    const enricher = { ...actor, scopes: ['crm:enrich'] };
    const stored = { id: 47, title: 'Deal', description: 'Old text', updatedAt: '2026-01-01T00:00:00Z' };
    let puts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        if (request.method !== 'GET') {
          puts++;
          if (puts === 1) return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
          stored.description = 'New text';
          stored.updatedAt = new Date().toISOString();
          return Response.json({ data: stored });
        }
        return Response.json({ data: stored });
      }),
    );
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, enricher, 'crm_enrich_deal', {
      requestId: 'enrich-47',
      id: 47,
      patch: { description: 'New text' },
    });
    await exhaust(env, queued.operationId, { legacy: true });
    const recent = stored.updatedAt;
    stored.updatedAt = new Date().toISOString();
    await expect(retryDirectOperation(env, enricher, { operationId: queued.operationId })).resolves.toMatchObject({
      retried: false,
      pendingReasons: ['UPSTREAM_EFFECT_POSSIBLE'],
      possibleEffects: [{ kind: 'deal', id: 47 }],
    });
    stored.updatedAt = recent;
    await expect(retryDirectOperation(env, enricher, { operationId: queued.operationId })).resolves.toMatchObject({
      state: 'applied',
      retried: true,
      evidence: 'no_effect_found',
    });
    expect(puts).toBe(2);
  });

  it('lists the parent tasks with the date bound Agendor requires before resending a task', async () => {
    const listings: URL[] = [];
    let posts = 0;
    const task = {
      id: 880,
      text: 'Call back about proposal 1582',
      type: 'WhatsApp',
      dueDate: '2026-12-15T13:00:00Z',
      assignedUsers: [{ id: 1 }],
      deal: { id: 5 },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        const url = new URL(request.url);
        if (request.method === 'POST') {
          if (++posts === 1) return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
          return Response.json({ data: task });
        }
        if (url.pathname.endsWith('/deals/5/tasks')) {
          listings.push(url);
          return Response.json({ data: [], links: { next: null } });
        }
        if (url.pathname.endsWith('/users'))
          return Response.json({ data: [{ id: 1, name: 'Owner', active: true }], links: { next: null } });
        if (url.pathname.endsWith('/tasks/880')) return Response.json({ data: task });
        return Response.json({ data: { id: 5, title: 'Deal' } });
      }),
    );
    const env = budgetedEnv();
    const queued = await executeDirectCommand(env, actor, 'crm_create_task', {
      requestId: 'task-1582',
      parent: { kind: 'deal', id: 5 },
      record: {
        text: 'Call back about proposal 1582',
        type: 'WHATSAPP',
        assigned_users: [1],
        due_date: '2026-12-15T13:00:00Z',
      },
    });
    await exhaust(env, queued.operationId, { legacy: true });
    await expect(retryDirectOperation(env, actor, { operationId: queued.operationId })).resolves.toMatchObject({
      state: 'applied',
      retried: true,
      evidence: 'no_effect_found',
    });
    expect(posts).toBe(2);
    expect(listings).toHaveLength(1);
    expect(Date.parse(listings[0]!.searchParams.get('updatedDateGt')!)).toBeLessThan(Date.now());
  });
});
