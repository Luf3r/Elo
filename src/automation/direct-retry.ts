import { z } from 'zod';
import type { Env } from '../env';
import { requireCapabilities, type AuthContext } from '../auth';
import { TENANT_ACCOUNT_KEY } from '../app/config/tenant';
import { SafeError } from '../shared/errors';
import { throwIfCancelled } from '../shared/cancellation';
import { parseInput } from '../agendor/crm/schemas';
import type { AgendorCrmClient, CrmMutationRef, PagedResult } from '../agendor/crm/types';
import { createAgendorCrmClient, INTERACTIVE_BUDGET_MAX_WAIT_MS } from './clients';
import { accountState } from './state/budget';
import { automationActor, readWorkflow } from './service';
import { unavailable } from './usecases/context';
import { canonical, type ExecutionCommand, type ExecutionOperation } from './operations';
import { resumeOperation } from './execution/executor';
import { reconcileCommand } from './execution/reconciliation';
import { authorizedPlanSchema, catalogSnapshotSchema, syncPlanSchema } from './schemas';
import { readJson } from '../shared/json';
import { directExecutionDeps, directParent, settleDirectResult } from './direct';
import type { MutationCommand, OperationStatus } from './types';

export const retryOperationInputSchema = z.strictObject({ operationId: z.string().trim().min(1).max(200) });

/** How the retry knows that no earlier attempt reached the CRM. */
export type RetryEvidence = 'never_sent' | 'no_effect_found';
export type RetryResult = OperationStatus & {
  retried: boolean;
  evidence?: RetryEvidence;
  /** Records that may be the effect of an earlier attempt; the operator must check them. */
  possibleEffects?: CrmMutationRef[];
};

const MAX_EFFECT_PAGES = 5;
/** Agendor stamps `createdAt` on its own clock; a wide margin keeps the search conservative. */
const EFFECT_WINDOW_MARGIN_MS = 3_600_000;

function sentBefore(ledger: ExecutionCommand | undefined): boolean {
  return !!ledger && ledger.attempts > 0 && !ledger.neverSent && !['ready', 'retry'].includes(ledger.state);
}

function normalized(value: unknown): string | undefined {
  return typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase() : undefined;
}

/**
 * Read-only search for a record an earlier attempt of a direct creation could have produced. A POST
 * creates the record with exactly the requested title (deals) or text (tasks) under the requested
 * parent, so any such record created since the operation is reported as a possible effect, whatever
 * its other fields. Only a complete listing with no candidate proves that nothing was created.
 */
async function findPossibleEffects(
  command: MutationCommand,
  operation: ExecutionOperation,
  reads: Pick<AgendorCrmClient, 'searchDeals' | 'listTasks'>,
): Promise<{ complete: boolean; refs: CrmMutationRef[] } | undefined> {
  const parent = directParent(command);
  if (!parent || !('payload' in command)) return;
  let list: (page: number) => Promise<PagedResult<unknown>>;
  let kind: 'deal' | 'task';
  let field: 'title' | 'text';
  if (command.kind === 'create_deal' && (parent.kind === 'organization' || parent.kind === 'person')) {
    const createdAtGt = new Date(operation.createdAt - EFFECT_WINDOW_MARGIN_MS).toISOString();
    const filter = parent.kind === 'organization' ? { organizationId: parent.id } : { personId: parent.id };
    list = (page) => reads.searchDeals({ ...filter, createdAtGt, page, perPage: 100 });
    kind = 'deal';
    field = 'title';
  } else if (command.kind === 'create_task' && parent.kind !== 'task') {
    const filter =
      parent.kind === 'deal'
        ? { dealId: parent.id }
        : parent.kind === 'person'
          ? { personId: parent.id }
          : { organizationId: parent.id };
    list = (page) => reads.listTasks({ ...filter, page, perPage: 100 });
    kind = 'task';
    field = 'text';
  } else return;
  const expected = normalized((command.payload as Record<string, unknown>)[field]);
  if (!expected) return;
  const refs: CrmMutationRef[] = [];
  for (let page = 1; page <= MAX_EFFECT_PAGES; page++) {
    const result = await list(page);
    for (const item of result.items) {
      const record = item !== null && typeof item === 'object' ? (item as Record<string, unknown>) : undefined;
      const id = record?.id;
      if (typeof id !== 'number') return { complete: false, refs };
      if (normalized(record?.[field]) === expected) refs.push({ kind, id });
    }
    if (!result.pageInfo.hasNext) return { complete: true, refs };
    if (result.pageInfo.nextPage !== page + 1) break;
  }
  return { complete: false, refs };
}

/**
 * Retry a direct CRM write (`crm_create_*`, `crm_enrich_*`, `crm_update_*`) whose operation stopped in
 * review or with expired authorization, under the same operation, command and requestId. The write is
 * only sent again when no earlier attempt can have taken effect: the ledger proves it was never sent,
 * or, for a creation whose sends were never answered, a complete CRM listing under the same parent
 * finds no record with the requested title/text. A write the CRM answered is reconciled, never resent.
 */
export async function retryDirectOperation(
  env: Env,
  auth: AuthContext,
  raw: unknown,
  signal?: AbortSignal,
): Promise<RetryResult> {
  const { operationId } = parseInput(retryOperationInputSchema, raw);
  const caller = automationActor(auth);
  const repo = accountState(env);
  const operation = await repo.getOperation(operationId);
  if (
    !operation ||
    operation.input.authorization.actor.userId !== caller.userId ||
    operation.input.authorization.actor.clientId !== caller.clientId
  )
    return unavailable('Operation unavailable.');
  const workflow = await readWorkflow(repo, operation.input.basis.lease.workId);
  const direct = workflow?.direct;
  if (!workflow || !direct) return unavailable('Operation unavailable.');
  requireCapabilities(auth, [direct.capability]);
  if (!['review', 'authorization_expired'].includes(operation.status.state))
    throw new SafeError(
      'CONFLICT',
      'Only a direct operation in review or with expired authorization can be retried.',
      false,
      409,
    );
  const commands = operation.input.authorization.plan.orderedCommands;
  if (commands.length !== 1 || canonical(commands[0]) !== canonical(direct.command))
    return unavailable('Operation unavailable.');
  const command = direct.command;
  const ledger = await repo.getExecutionCommand(command.commandKey);
  const stay = (pendingReasons: string[], possibleEffects?: CrmMutationRef[]): RetryResult => ({
    ...operation.status,
    pendingReasons: [...new Set([...pendingReasons])],
    retried: false,
    ...(possibleEffects?.length ? { possibleEffects } : {}),
  });
  if (ledger && ledger.operationId !== operationId) return stay(['COMMAND_OWNED_BY_OTHER_OPERATION']);
  const reads = createAgendorCrmClient(env, { signal, budgetWaitMs: INTERACTIVE_BUDGET_MAX_WAIT_MS });
  let evidence: RetryEvidence = 'never_sent';
  if (ledger?.state === 'confirmed' || ledger?.receipt.crmRef) {
    // The CRM answered this write: prove it by reads, never send it again.
    if (ledger.state !== 'confirmed') {
      const result = await reconcileCommand(command.commandKey, { repository: repo, reads });
      if (result.state !== 'confirmed') return stay(['UPSTREAM_EFFECT_NOT_UNIQUELY_PROVEN']);
    }
    const status = await repo.setOperationStatus(operationId, {
      operationId,
      state: 'applied',
      receipts: [],
      pendingReasons: [],
    });
    await repo.completeDirectOperation(operationId);
    return { ...status, retried: false };
  }
  if (sentBefore(ledger)) {
    if (ledger!.state === 'sending' && ledger!.nextAttemptAt > Date.now()) return stay(['DISPATCH_IN_PROGRESS']);
    const found = await findPossibleEffects(command, operation, reads).catch(() => ({
      complete: false,
      refs: [] as CrmMutationRef[],
    }));
    if (!found) return stay(['RETRY_REQUIRES_PROOF_OF_NO_EFFECT']);
    if (found.refs.length) return stay(['UPSTREAM_EFFECT_POSSIBLE'], found.refs);
    if (!found.complete) return stay(['RETRY_EFFECT_CHECK_INCOMPLETE']);
    evidence = 'no_effect_found';
  }
  // Pin the ledger the proof was made against: a concurrent send or settlement aborts the retry.
  const expected = canonical([(await repo.getExecutionCommand(command.commandKey)) ?? null]);
  if (expected !== canonical([ledger ?? null])) return stay(['STATE_CHANGED_BEFORE_DISPATCH']);
  throwIfCancelled(signal);
  // A fresh lease, snapshot and plan version, as the first call built them, so every dispatch guard
  // (fence, plan, basis, authorization) checks the retry exactly like a new direct write.
  const lease = await repo.reserveWork({
    requestId: 'direct:' + operation.input.requestId,
    target: workflow.lease.target,
    mode: 'apply',
    actor: caller,
    payloadDigest: direct.digest,
  });
  const previous = operation.input.basis;
  const basis = {
    lease,
    customerId: previous.customerId,
    snapshotVersion: previous.snapshotVersion + 1,
    contextVersion: previous.contextVersion,
    catalogVersion: previous.catalogVersion,
  };
  const source = command.sourceRefs[0]!;
  workflow.lease = lease;
  workflow.basis = basis;
  await repo.installSnapshot(
    lease,
    {
      workId: lease.workId,
      snapshotVersion: basis.snapshotVersion,
      contextVersion: basis.contextVersion,
      catalogVersion: basis.catalogVersion,
      readAt: new Date().toISOString(),
      sources: [source],
      messages: [],
      records: [],
      coverage: { complete: true, pagesRead: 0, missingReasons: [] },
    },
    { ...workflow, revision: workflow.revision + 1 },
  );
  workflow.revision++;
  const plan = syncPlanSchema.parse({
    ...operation.input.authorization.plan,
    version: operation.input.authorization.plan.version + 1,
    policyVersion: (await repo.getExecutionPolicy())?.version ?? 1,
  });
  await repo.savePlan(plan, basis);
  const authorization = authorizedPlanSchema.parse({
    plan,
    actor: caller,
    commandCapabilities: [{ commandKey: command.commandKey, capabilities: [direct.capability] }],
    validUntil: new Date(Math.min(caller.expiresAt, Date.now() + 300_000)).toISOString(),
  });
  const rearmed = await repo.rearmOperation(operationId, expected, {
    requestId: operation.input.requestId,
    accountKey: TENANT_ACCOUNT_KEY,
    authorization,
    basis,
    catalogJson: operation.input.catalogJson,
  });
  await repo.recordOperationRetried(operationId, caller);
  const catalog = readJson(catalogSnapshotSchema, operation.input.catalogJson, 'operation.input.catalogJson');
  const result = await resumeOperation(
    rearmed,
    directExecutionDeps(env, {
      basis,
      requestId: operation.input.requestId,
      catalog,
      digest: direct.digest,
      signal,
    }),
  );
  return { ...(await settleDirectResult(env, result)), retried: true, evidence };
}
