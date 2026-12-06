import { afterEach, expect, it, vi } from 'vitest';
import * as chat from '../src/automation/clients';
import * as crm from '../src/automation/clients';
import { recordAttachmentDelivery } from '../src/automation/attachment-delivery';
import { createAutomationService } from '../src/automation/service';
import { budgetMock, testEnv } from './helpers';
import type { PrepareInput } from '../src/automation/types';
import type { AttachmentResult } from '../src/shared/contracts/chat';
import { buildActor, buildAnalysis, buildCoverage, buildPageInfo } from './fixtures/builders';

afterEach(() => {
  vi.restoreAllMocks();
});

const owner = { userId: 'attachment-owner', clientId: 'attachment-client' };

async function fixture(fileType?: string) {
  const runtime = testEnv({ AGENDOR_CHAT_TOKEN: 'synthetic', AGENDOR_CHAT_ACCOUNT_ID: '123' });
  budgetMock(runtime).mockResolvedValue({ allowed: true, reservationId: 'test' });
  const actor = buildActor({
    ...owner,
    scopes: ['automation:process', 'automation:manage', 'automation:read', 'crm:read', 'chat:read'],
  });
  const chatClient = chat.createAgendorChatClient(runtime);
  const crmClient = crm.createAgendorCrmClient(runtime);
  const complete = buildCoverage();
  const sentAt = Math.floor(Date.now() / 1000) - 3600;
  vi.spyOn(chat, 'createAgendorChatClient').mockReturnValue({
    ...chatClient,
    getContact: async (id) => ({ contact: { id, name: 'Synthetic Customer' }, coverage: complete }),
    getConversation: async (id) => ({
      id,
      inboxId: 4101,
      contact: { id: 2, name: 'Synthetic Customer' },
      coverage: complete,
    }),
    listMessages: async (id) => ({
      conversationId: id,
      messages: [
        {
          id: 201,
          conversationId: id,
          createdAt: sentAt,
          direction: 'incoming',
          senderType: 'contact',
          content: 'Segue a foto do ponto de coleta',
        },
      ],
      coverage: complete,
    }),
    listAttachments: async () => ({
      attachments: [{ id: 301, messageId: 201, mimeType: 'image/jpeg', ...(fileType ? { fileType } : {}) }],
      coverage: complete,
    }),
  });
  const pageInfo = buildPageInfo();
  vi.spyOn(crm, 'createAgendorCrmClient').mockReturnValue({
    ...crmClient,
    searchPeople: async () => ({ items: [], pageInfo }),
    searchOrganizations: async () => ({ items: [{ id: 11, name: 'Synthetic Customer' }], pageInfo }),
    getOrganization: async (id) => ({ id, name: 'Synthetic Customer' }),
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
  const prepare = async (conversationId: number) => {
    const input: PrepareInput = {
      requestId: `attachment-${conversationId}`,
      target: { kind: 'conversation', conversationId },
      mode: 'preview',
    };
    const result = await service.prepare(input);
    if (result.state !== 'ready') throw Error('fixture preparation failed');
    return result.work;
  };
  const submit = (
    work: Awaited<ReturnType<typeof prepare>>,
    attachments?: { attachmentId: number; outcome: 'read' | 'unreadable' }[],
  ) =>
    service.submit({
      workId: work.workId,
      leaseToken: work.leaseToken,
      expectedSnapshotVersion: work.snapshotVersion,
      expectedContextVersion: work.contextVersion,
      analysis: {
        ...buildAnalysis({ facts: [], demands: [] }),
        customerSelection: { kind: 'organization', id: 11 },
        ...(attachments ? { attachments } : {}),
      },
    });
  const deliver = (mimeType: string, content: Partial<AttachmentResult> = { data: 'AA==' }) =>
    recordAttachmentDelivery(
      runtime,
      { ...owner, scopes: ['chat:read'] },
      {
        conversationId: 101,
        attachmentId: 301,
        status: 'available',
        pending: false,
        mimeType,
        contentComplete: true,
        sha256: 'a'.repeat(64),
        ...content,
      },
    );
  return { prepare, submit, deliver, service };
}

it('keeps a recent unread attachment blocking and rejects an unproven read claim', async () => {
  const f = await fixture();
  const work = await f.prepare(101);
  expect(work.coverage.missingReasons).toContain('attachments_not_read');
  const unproven = await f.submit(work, [{ attachmentId: 301, outcome: 'read' }]);
  expect(unproven.reviewReasons).toContain('ATTACHMENT_READ_UNVERIFIED');
});

it('accepts a read declaration for an image the server delivered in full to the same client', async () => {
  const f = await fixture();
  expect(await f.deliver('application/pdf')).toBe(false);
  expect(await f.deliver('image/jpeg')).toBe(true);
  const work = await f.prepare(101);
  const plan = await f.submit(work, [{ attachmentId: 301, outcome: 'read' }]);
  expect(plan.reviewReasons ?? []).not.toContain('SNAPSHOT_COVERAGE_INCOMPLETE');
  expect(plan.reviewReasons ?? []).not.toContain('ATTACHMENT_READ_UNVERIFIED');
});

it('accepts a read declaration for audio delivered as its Agendor Chat transcription', async () => {
  const f = await fixture();
  expect(await f.deliver('audio/ogg')).toBe(false);
  expect(await f.deliver('audio/ogg', { text: 'Synthetic audio text.' })).toBe(false);
  expect(
    await f.deliver('audio/ogg', { representation: 'upstream_transcription', text: 'Synthetic audio text.' }),
  ).toBe(true);
  const work = await f.prepare(101);
  const plan = await f.submit(work, [{ attachmentId: 301, outcome: 'read' }]);
  expect(plan.reviewReasons ?? []).not.toContain('SNAPSHOT_COVERAGE_INCOMPLETE');
  expect(plan.reviewReasons ?? []).not.toContain('ATTACHMENT_READ_UNVERIFIED');
});

it('lets an unread optional image through coverage and keeps it as a reviewer note', async () => {
  const f = await fixture('image');
  const work = await f.prepare(101);
  const plan = await f.submit(work);
  expect(plan.reviewReasons ?? []).not.toContain('SNAPSHOT_COVERAGE_INCOMPLETE');
  expect(plan.reviewReasons ?? []).not.toContain('ATTACHMENT_UNREADABLE');
  expect(plan.state).toBe('review');
  expect(JSON.stringify(await f.service.listReviews({}))).toContain('OPTIONAL_ATTACHMENTS_UNREAD');
});

it('rejects a declaration for an attachment absent from the prepared snapshot', async () => {
  const f = await fixture();
  const work = await f.prepare(101);
  await expect(f.submit(work, [{ attachmentId: 999, outcome: 'read' }])).rejects.toMatchObject({
    code: 'INVALID_INPUT',
  });
});
