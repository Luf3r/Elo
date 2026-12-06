import { afterEach, expect, it, vi } from 'vitest';
import * as clients from '../src/automation/clients';
import { createAutomationService } from '../src/automation/service';
import type { AgentAnalysis, PrepareInput, PreparedWork } from '../src/automation/types';
import { budgetMock, testEnv } from './helpers';
import { buildActor, buildCoverage, buildPageInfo } from './fixtures/builders';

afterEach(() => {
  vi.restoreAllMocks();
});

async function fixture(contact: { id: number; phoneNumber?: string } = { id: 2 }) {
  const runtime = testEnv({ AGENDOR_CHAT_TOKEN: 'synthetic', AGENDOR_CHAT_ACCOUNT_ID: '123' });
  budgetMock(runtime).mockResolvedValue({ allowed: true, reservationId: 'test' });
  const actor = buildActor({
    userId: 'non-customer-owner',
    clientId: 'non-customer-client',
    scopes: ['automation:process', 'automation:manage', 'automation:read', 'crm:read', 'chat:read'],
  });
  const chatClient = clients.createAgendorChatClient(runtime);
  const crmClient = clients.createAgendorCrmClient(runtime);
  const complete = buildCoverage();
  const listMessages = vi.fn(async (id: number) => ({
    conversationId: id,
    messages: [
      {
        id: 201,
        conversationId: id,
        createdAt: Math.floor(Date.now() / 1000) - 3600,
        direction: 'incoming' as const,
        senderType: 'contact',
        content: 'Segue o laudo das amostras internas.',
      },
    ],
    coverage: complete,
  }));
  vi.spyOn(clients, 'createAgendorChatClient').mockReturnValue({
    ...chatClient,
    getContact: async (id) => ({ contact: { ...contact, id, name: 'Synthetic Lab' }, coverage: complete }),
    getConversation: async (id) => ({ id, inboxId: 4101, contact: { id: contact.id }, coverage: complete }),
    listMessages,
    listAttachments: async () => ({ attachments: [], coverage: complete }),
  });
  const pageInfo = buildPageInfo();
  vi.spyOn(clients, 'createAgendorCrmClient').mockReturnValue({
    ...crmClient,
    searchPeople: async () => ({ items: [], pageInfo }),
    searchOrganizations: async () => ({ items: [], pageInfo }),
    getConfiguration: async (input) => ({
      ...input,
      items: [],
      pageInfo,
      fetchedAt: new Date().toISOString(),
      coverage: { status: 'complete', pages: [1] },
    }),
  });
  const service = createAutomationService(runtime, actor);
  await service.updatePolicy({ expectedVersion: 1, patch: { mode: 'preview' } });
  const prepare = (conversationId = 101) => {
    const input: PrepareInput = {
      requestId: `non-customer-${conversationId}`,
      target: { kind: 'conversation', conversationId },
      mode: 'preview',
    };
    return service.prepare(input);
  };
  const submit = (work: PreparedWork, analysis: Partial<AgentAnalysis> = {}) =>
    service.submit({
      workId: work.workId,
      leaseToken: work.leaseToken,
      expectedSnapshotVersion: work.snapshotVersion,
      expectedContextVersion: work.contextVersion,
      analysis: {
        customerSelection: {
          kind: 'notCustomer',
          category: 'laboratory',
          description: 'Laboratório parceiro enviando laudo interno.',
          sources: [work.snapshot.sourceRefs!.find((s) => s.kind === 'message')!],
        },
        facts: [],
        demands: [],
        ambiguities: [],
        ...analysis,
      } as AgentAnalysis,
    });
  const actions = async () =>
    ((await service.getAudit({ limit: 100 })) as { entries: { action: string }[] }).entries.map((e) => e.action);
  return { service, prepare, submit, actions, listMessages };
}

it.each([
  ['Chat contact id', { id: 2 }, { chatContactId: 2, category: 'internal' as const }],
  [
    'normalized phone',
    { id: 3, phoneNumber: '+55 (11) 99999-0000' },
    { phone: '+5511999990000', category: 'internal' as const },
  ],
])('closes work for a contact ignored by %s before reading messages', async (_label, contact, entry) => {
  const f = await fixture(contact);
  await f.service.updatePolicy({ expectedVersion: 2, patch: { ignoredContacts: [entry] } });
  expect(await f.prepare()).toMatchObject({
    state: 'ignored',
    reason: 'CONTACT_IGNORED_BY_POLICY',
    category: 'internal',
    policyVersion: 3,
  });
  expect(f.listMessages).not.toHaveBeenCalled();
  expect(await f.actions()).toContain('work_ignored_by_policy_internal');
});

it('prepares normally when the contact is not on the list', async () => {
  const f = await fixture({ id: 4, phoneNumber: '+5511888880000' });
  await f.service.updatePolicy({
    expectedVersion: 2,
    patch: { ignoredContacts: [{ phone: '+5511999990000', category: 'vendor' }] },
  });
  expect((await f.prepare()).state).toBe('ready');
  expect(f.listMessages).toHaveBeenCalled();
});

it('closes a non-customer analysis with a noop plan and an audit code', async () => {
  const f = await fixture();
  const prepared = await f.prepare();
  if (prepared.state !== 'ready') throw Error('fixture preparation failed');
  const plan = await f.submit(prepared.work);
  expect(plan).toMatchObject({
    state: 'noop',
    orderedCommands: [],
    reviewIds: [],
    closure: { kind: 'not_customer', category: 'laboratory' },
  });
  expect(await f.actions()).toContain('work_closed_not_customer_laboratory');
});

it('keeps a doubtful non-customer claim in review with the claim visible to the reviewer', async () => {
  const f = await fixture();
  const prepared = await f.prepare();
  if (prepared.state !== 'ready') throw Error('fixture preparation failed');
  const source = prepared.work.snapshot.sourceRefs!.find(
    (s): s is typeof s & { kind: 'message' } => s.kind === 'message',
  )!;
  const plan = await f.submit(prepared.work, {
    ambiguities: [{ code: 'MAYBE_QUOTE', description: 'Pode ser pedido de orçamento.', sources: [source] }],
  });
  expect(plan).toMatchObject({ state: 'review', orderedCommands: [] });
  expect(plan.reviewReasons).toContain('NOT_CUSTOMER_AMBIGUOUS');
  const { reviews } = (await f.service.listReviews({})) as {
    reviews: { ambiguities?: { code: string; scope: string }[] }[];
  };
  expect(reviews[0]?.ambiguities).toEqual(
    expect.arrayContaining([expect.objectContaining({ code: 'NOT_CUSTOMER_CLAIM', scope: 'note' })]),
  );
  expect(await f.actions()).not.toContain('work_closed_not_customer_laboratory');
});
