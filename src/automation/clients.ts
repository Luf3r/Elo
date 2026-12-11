import {
  createAgendorChatClient as createChatAdapter,
  createConversationReader,
  type ChatClientOptions,
} from '../agendor/chat/client';
import { readCanonicalConversation as readCanonicalConversationAdapter } from '../agendor/chat/canonical';
import type { ChatContact } from '../agendor/chat/types';
import { createAgendorCrmClient as createCrmAdapter, type CrmClientOptions } from '../agendor/crm/client';
import {
  createCrmMutationClient as createCrmMutationAdapter,
  type CrmMutationDependencies,
} from '../agendor/crm/mutations';
import type { AgendorCrmClient, CrmMutationClient } from '../agendor/crm/types';
import type { InboxGuard } from '../agendor/ports';
import { assertInboxAllowed, isInboxAllowed } from '../domain/inbox-policy';
import type { Env } from '../env';
import {
  createBudgetGate,
  createWaitingBudgetGate,
  DIRECT_WRITE_BUDGET_MAX_WAIT_MS,
  INTERACTIVE_BUDGET_MAX_WAIT_MS,
} from './state/budget';

export { createConversationReader, DIRECT_WRITE_BUDGET_MAX_WAIT_MS, INTERACTIVE_BUDGET_MAX_WAIT_MS };

/** budgetWaitMs > 0 waits up to that long for shared credit before failing (interactive MCP reads). */
interface BudgetWaitOption {
  budgetWaitMs?: number;
}

export type AutomationChatClientOptions = Omit<ChatClientOptions, 'budgetGate' | 'inboxGuard'> &
  Partial<Pick<ChatClientOptions, 'budgetGate' | 'inboxGuard'>> &
  BudgetWaitOption;

export type AutomationCrmClientOptions = Omit<CrmClientOptions, 'budgetGate'> &
  Partial<Pick<CrmClientOptions, 'budgetGate'>> &
  BudgetWaitOption;

function sharedGate(
  env: Partial<Pick<Env, 'AUTOMATION_STATE'>>,
  product: 'crm' | 'chat',
  options: BudgetWaitOption & { signal?: AbortSignal },
) {
  const gate = createBudgetGate(env, product);
  return options.budgetWaitMs && options.budgetWaitMs > 0
    ? createWaitingBudgetGate(gate, { maxWaitMs: options.budgetWaitMs, signal: options.signal })
    : gate;
}

export type AutomationCrmMutationDependencies = Omit<CrmMutationDependencies, 'env' | 'budgetGate'> & {
  env: Pick<Env, 'AGENDOR_CRM_TOKEN'> & Partial<Pick<Env, 'AUTOMATION_STATE'>>;
  budgetGate?: CrmMutationDependencies['budgetGate'];
} & BudgetWaitOption;

export function createInboxGuard(policy?: { allowedInboxIds: readonly number[] }): InboxGuard {
  return {
    isAllowed: (inboxId) => isInboxAllowed(inboxId, policy),
    assertAllowed: (conversation) => assertInboxAllowed(conversation, policy),
  };
}

export function createAgendorChatClient(
  env: Pick<Env, 'AGENDOR_CHAT_TOKEN' | 'AGENDOR_CHAT_ACCOUNT_ID'> & Partial<Pick<Env, 'AUTOMATION_STATE'>>,
  options: AutomationChatClientOptions = {},
) {
  const { budgetWaitMs, ...adapterOptions } = options;
  return createChatAdapter(env, {
    ...adapterOptions,
    budgetGate: options.budgetGate ?? sharedGate(env, 'chat', { budgetWaitMs, signal: options.signal }),
    inboxGuard: options.inboxGuard ?? createInboxGuard(),
  });
}

export function createAgendorCrmClient(
  env: Pick<Env, 'AGENDOR_CRM_TOKEN'> & Partial<Pick<Env, 'AUTOMATION_STATE'>>,
  options: AutomationCrmClientOptions = {},
): AgendorCrmClient {
  const { budgetWaitMs, ...adapterOptions } = options;
  return createCrmAdapter(env, {
    ...adapterOptions,
    budgetGate: options.budgetGate ?? sharedGate(env, 'crm', { budgetWaitMs, signal: options.signal }),
  });
}

export function createCrmMutationClient(deps: AutomationCrmMutationDependencies): CrmMutationClient {
  const { budgetWaitMs, ...adapterDeps } = deps;
  return createCrmMutationAdapter({
    ...adapterDeps,
    budgetGate: deps.budgetGate ?? sharedGate(deps.env, 'crm', { budgetWaitMs, signal: deps.signal }),
  });
}

export function readCanonicalConversation(
  deps: {
    getConversation(id: number): Promise<{ id: number; inboxId?: number; contact?: ChatContact | null }>;
    getContact(id: number): Promise<{ contact: ChatContact | null }>;
  },
  id: number,
  policy: { allowedInboxIds: readonly number[] } | InboxGuard,
) {
  const guard = 'assertAllowed' in policy ? policy : createInboxGuard(policy);
  return readCanonicalConversationAdapter(deps, id, guard);
}
