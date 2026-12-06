import { allowBudget } from './helpers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgendorChatClient } from '../src/automation/clients';
beforeEach(() =>
  vi.stubGlobal('fetch', () => {
    throw new Error('Network blocked by synthetic fixture');
  }),
);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const env = { AGENDOR_CHAT_TOKEN: 'synthetic-token', AGENDOR_CHAT_ACCOUNT_ID: '100' };
function attachmentClient(url: string, response: () => Response, maxAttachmentBytes?: number) {
  let downloads = 0;
  const client = createAgendorChatClient(env, {
    budgetGate: allowBudget,
    maxAttachmentBytes,
    request: async (request) => {
      if (request.url.endsWith('/attachments'))
        return Response.json({ payload: [{ id: 400, data_url: url, file_type: 'file' }] });
      downloads++;
      expect(request.headers.has('api_access_token')).toBe(false);
      expect(request.redirect).toBe('manual');
      return response();
    },
  });
  return { client, count: () => downloads };
}
describe('authorized Chat attachments', () => {
  it('rejects untrusted origins before network access and never takes a caller URL', async () => {
    const { client, count } = attachmentClient('https://cdn.example.invalid/private', () => new Response('SYNTHETIC'));
    const result = await client.readAttachment({ conversationId: 200, attachmentId: 400 });
    expect(result).toMatchObject({ status: 'unavailable', reason: 'origin_not_allowed', pending: true });
    expect(count()).toBe(0);
    await expect(
      client.readAttachment({ conversationId: 200, attachmentId: 400, url: 'https://example.invalid' } as never),
    ).rejects.toBeDefined();
  });
  it.each([302, 403, 404, 410])(
    'returns sanitized unavailable result for redirect or expired URL (%s)',
    async (status) => {
      const { client, count } = attachmentClient(
        'https://chat.agendor.com.br/files/synthetic',
        () => new Response('PRIVATE', { status, headers: { location: 'https://example.invalid' } }),
      );
      const result = await client.readAttachment({ conversationId: 200, attachmentId: 400 });
      expect(result.status).toBe('unavailable');
      expect(result.pending).toBe(true);
      expect(JSON.stringify(result)).not.toContain('PRIVATE');
      expect(count()).toBe(1);
    },
  );
  it('follows the observed Agendor Chat attachment redirect to its exact production S3 origin', async () => {
    const requests: string[] = [];
    const client = createAgendorChatClient(env, {
      budgetGate: allowBudget,
      request: async (request) => {
        if (request.url.endsWith('/attachments'))
          return Response.json({
            payload: [{ id: 400, data_url: 'https://chat.agendor.com.br/files/synthetic', file_type: 'file' }],
          });
        requests.push(new URL(request.url).origin);
        if (requests.length === 1)
          return new Response(null, {
            status: 302,
            headers: {
              location: 'https://agendor-chat-sa-production.s3.sa-east-1.amazonaws.com/synthetic?signature=secret',
            },
          });
        return new Response('SYNTHETIC', { headers: { 'content-type': 'text/plain' } });
      },
    });
    const result = await client.readAttachment({ conversationId: 200, attachmentId: 400 });
    expect(result).toMatchObject({ status: 'available', mimeType: 'text/plain', text: 'SYNTHETIC' });
    expect(requests).toEqual([
      'https://chat.agendor.com.br',
      'https://agendor-chat-sa-production.s3.sa-east-1.amazonaws.com',
    ]);
  });
  it('enforces the smaller client byte limit during streaming', async () => {
    const { client } = attachmentClient(
      'https://chat.agendor.com.br/files/synthetic',
      () => new Response(new Uint8Array(33), { headers: { 'content-type': 'text/plain' } }),
      32,
    );
    expect(await client.readAttachment({ conversationId: 200, attachmentId: 400 })).toMatchObject({
      reason: 'size_limit',
      pending: true,
    });
  });
  it('returns supported text and images without Chat credentials on the download', async () => {
    for (const mime of ['text/plain', 'image/png']) {
      const { client } = attachmentClient(
        'https://chat.agendor.com.br/files/synthetic',
        () => new Response('SYNTHETIC', { headers: { 'content-type': mime } }),
      );
      expect(await client.readAttachment({ conversationId: 200, attachmentId: 400 })).toMatchObject({
        status: 'available',
        mimeType: mime,
        pending: false,
      });
    }
  });
  it('rejects unsupported HTML without returning a signed URL', async () => {
    const { client } = attachmentClient(
      'https://chat.agendor.com.br/files/synthetic',
      () => new Response('SYNTHETIC', { headers: { 'content-type': 'text/html' } }),
    );
    expect(await client.readAttachment({ conversationId: 200, attachmentId: 400 })).toMatchObject({
      reason: 'unsupported_format',
      pending: true,
    });
  });
  it('only downloads an attachment present in the authorized conversation list', async () => {
    const { client, count } = attachmentClient(
      'https://chat.agendor.com.br/files/synthetic',
      () => new Response('SYNTHETIC'),
    );
    expect(await client.readAttachment({ conversationId: 200, attachmentId: 401 })).toMatchObject({
      reason: 'attachment_listing_incomplete',
    });
    expect(count()).toBe(0);
  });
  it('enforces the hard twenty MiB cap even if the client limit is larger', async () => {
    const { client } = attachmentClient(
      'https://chat.agendor.com.br/files/synthetic',
      () => new Response(new Uint8Array(20 * 1_048_576 + 1), { headers: { 'content-type': 'image/png' } }),
      30 * 1_048_576,
    );
    expect(await client.readAttachment({ conversationId: 200, attachmentId: 400 })).toMatchObject({
      reason: 'size_limit',
    });
  });
  it('bounds attachment JSON metadata to one MiB before parsing', async () => {
    const client = createAgendorChatClient(env, {
      budgetGate: allowBudget,
      request: async () => new Response(' '.repeat(1_048_577)),
    });
    await expect(client.listAttachments(200)).rejects.toMatchObject({ code: 'UPSTREAM_INVALID_RESPONSE' });
  });
  it('rejects credential-bearing URLs and malformed or missing authorization metadata', async () => {
    const { client, count } = attachmentClient(
      'https://user:pass@chat.agendor.com.br/files/synthetic',
      () => new Response('SYNTHETIC'),
    );
    expect(await client.readAttachment({ conversationId: 200, attachmentId: 400 })).toMatchObject({
      reason: 'origin_not_allowed',
    });
    expect(count()).toBe(0);
  });
  it('does not download when attachment metadata contradicts the conversation ID', async () => {
    const client = createAgendorChatClient(env, {
      budgetGate: allowBudget,
      request: async (request) => {
        if (!request.url.endsWith('/attachments')) throw new Error('Unexpected synthetic download');
        return Response.json({
          payload: [{ id: 400, conversation_id: 201, data_url: 'https://chat.agendor.com.br/files/synthetic' }],
        });
      },
    });
    await expect(client.readAttachment({ conversationId: 200, attachmentId: 400 })).rejects.toMatchObject({
      code: 'UPSTREAM_INVALID_RESPONSE',
    });
  });
  it('times out a stalled attachment body and releases the reader', async () => {
    vi.useFakeTimers();
    let cancelled = false;
    const { client } = attachmentClient(
      'https://chat.agendor.com.br/files/synthetic',
      () =>
        new Response(
          new ReadableStream({
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { 'content-type': 'text/plain' } },
        ),
    );
    const result = client.readAttachment({ conversationId: 200, attachmentId: 400 });
    await vi.advanceTimersByTimeAsync(30_001);
    const outcome = await Promise.race([result, Promise.resolve('still_pending')]);
    expect(outcome).toMatchObject({ status: 'unavailable', reason: 'download_timeout', pending: true });
    expect(cancelled).toBe(true);
  });
  it('times out stalled attachment metadata without exposing its body', async () => {
    vi.useFakeTimers();
    const client = createAgendorChatClient(env, {
      budgetGate: allowBudget,
      request: async () => new Response(new ReadableStream()),
    });
    const result = client.listAttachments(200).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(10_001);
    const outcome = await Promise.race([result, Promise.resolve('still_pending')]);
    expect(outcome).toMatchObject({ code: 'UPSTREAM_TIMEOUT' });
  });
  describe('audio with an Agendor Chat transcription', () => {
    const transcribed = {
      status: 'completed',
      text: '  Synthetic quote request.  ',
      language: 'pt',
      duration_seconds: 4.2,
      truncated: false,
    };
    function audioClient(
      message: Record<string, unknown> | null,
      attachment: Record<string, unknown> = { file_type: 'audio', message_id: 900 },
    ) {
      let downloads = 0;
      const routes: string[] = [];
      const client = createAgendorChatClient(env, {
        budgetGate: allowBudget,
        request: async (request) => {
          const url = new URL(request.url);
          if (url.pathname.endsWith('/attachments'))
            return Response.json({
              payload: [{ id: 400, data_url: 'https://chat.agendor.com.br/files/audio', ...attachment }],
            });
          if (url.pathname.endsWith('/messages')) {
            routes.push(url.pathname + url.search);
            return Response.json({ payload: message ? [message] : [] });
          }
          downloads++;
          return new Response(new Uint8Array(8), { headers: { 'content-type': 'audio/ogg' } });
        },
      });
      return { client, count: () => downloads, routes };
    }
    const audioMessage = (overrides: Record<string, unknown> = {}) => ({
      id: 900,
      conversation_id: 200,
      message_type: 0,
      attachments: [{ id: 400, message_id: 900, file_type: 'audio' }],
      content_attributes: { transcription: transcribed },
      ...overrides,
    });
    it('returns the message transcription as complete text without downloading the audio', async () => {
      const { client, count, routes } = audioClient(audioMessage());
      const result = await client.readAttachment({ conversationId: 200, attachmentId: 400 });
      expect(result).toMatchObject({
        status: 'available',
        pending: false,
        mimeType: 'audio/unknown',
        representation: 'upstream_transcription',
        text: 'Synthetic quote request.',
        contentComplete: true,
        offset: 0,
        nextOffset: null,
        totalBytes: 24,
      });
      expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(result.data).toBeUndefined();
      expect(routes).toEqual(['/api/v1/accounts/100/conversations/200/messages?after=899']);
      expect(count()).toBe(0);
    });
    it.each([
      ['a missing message', null],
      [
        'a pending transcription',
        audioMessage({ content_attributes: { transcription: { ...transcribed, status: 'pending' } } }),
      ],
      [
        'a truncated transcription',
        audioMessage({ content_attributes: { transcription: { ...transcribed, truncated: true } } }),
      ],
      [
        'an empty transcription',
        audioMessage({ content_attributes: { transcription: { ...transcribed, text: '  ' } } }),
      ],
      [
        'an oversized transcription',
        audioMessage({ content_attributes: { transcription: { ...transcribed, text: 'x'.repeat(32_769) } } }),
      ],
      ['no transcription', audioMessage({ content_attributes: {} })],
      ['a message from another conversation', audioMessage({ conversation_id: 201 })],
      [
        'a message with two audio attachments',
        audioMessage({
          attachments: [
            { id: 400, file_type: 'audio' },
            { id: 401, file_type: 'audio' },
          ],
        }),
      ],
      ['a message whose audio is another attachment', audioMessage({ attachments: [{ id: 401, file_type: 'audio' }] })],
    ])('falls back to the file download for %s', async (_label, message) => {
      const { client, count } = audioClient(message);
      const result = await client.readAttachment({ conversationId: 200, attachmentId: 400 });
      expect(result.representation).toBeUndefined();
      expect(count()).toBe(1);
    });
    it('never looks up a transcription for non-audio files or binary continuations', async () => {
      const file = audioClient(audioMessage(), { file_type: 'file', message_id: 900 });
      expect(
        (await file.client.readAttachment({ conversationId: 200, attachmentId: 400 })).representation,
      ).toBeUndefined();
      const continuation = audioClient(audioMessage());
      const result = await continuation.client.readAttachment({
        conversationId: 200,
        attachmentId: 400,
        offset: 0,
        expectedSha256: 'a'.repeat(64),
      });
      expect(result.representation).toBeUndefined();
      expect([...file.routes, ...continuation.routes]).toEqual([]);
      expect(file.count() + continuation.count()).toBe(2);
    });
  });
});
