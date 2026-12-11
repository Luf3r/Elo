import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { createAgendorChatClient, INTERACTIVE_BUDGET_MAX_WAIT_MS } from '../../src/automation/clients';
import { isChatConfigured } from '../../src/app/config/integrations';
import type { Env } from '../../src/env';

const bindings = env as unknown as {
  AGENDOR_CHAT_TOKEN?: string;
  AGENDOR_CHAT_ACCOUNT_ID?: string;
  AUTOMATION_STATE?: Env['AUTOMATION_STATE'];
  RUN_AGENDOR_CHAT_CONTRACT_TESTS?: string;
};
const enabled = isChatConfigured(bindings);
const client = enabled
  ? createAgendorChatClient(
      {
        AGENDOR_CHAT_TOKEN: bindings.AGENDOR_CHAT_TOKEN ?? '',
        AGENDOR_CHAT_ACCOUNT_ID: bindings.AGENDOR_CHAT_ACCOUNT_ID ?? '',
        // The client refuses to call Agendor without the shared request budget held by AUTOMATION_STATE,
        // and waits for credit like interactive MCP reads do instead of failing on a full window.
        AUTOMATION_STATE: bindings.AUTOMATION_STATE,
      },
      { budgetWaitMs: INTERACTIVE_BUDGET_MAX_WAIT_MS },
    )
  : null;
const pause = () => new Promise((resolve) => setTimeout(resolve, 350));
async function read<T>(operation: () => Promise<T>): Promise<T> {
  await pause();
  return operation();
}

describe.skipIf(!enabled).sequential('read-only Agendor Chat contract (response values are never logged)', () => {
  it('reads the configured account conversation page', async () => {
    const result = (await read(() => client!.listConversations())) as {
      conversations: unknown[];
      counts: Record<string, number>;
    };
    expect(Array.isArray(result.conversations)).toBe(true);
    expect(result.conversations.length).toBeLessThanOrEqual(25);
    expect(Object.values(result.counts).every((value) => Number.isInteger(value) && value >= 0)).toBe(true);
  });
  it('reads detail and one default page of messages when a conversation exists', async (context) => {
    const result = (await read(() => client!.listConversations())) as { conversations: Array<{ id: number }> };
    if (!result.conversations.length) {
      context.skip();
      return;
    }
    const id = result.conversations[0]!.id;
    const detail = (await read(() => client!.getConversation(id))) as { id: number };
    expect(detail.id).toBe(id);
    const messages = (await read(() => client!.listMessages(id))) as { conversationId: number; messages: unknown[] };
    expect(messages.conversationId).toBe(id);
    expect(messages.messages.length).toBeLessThanOrEqual(20);
  });
});
