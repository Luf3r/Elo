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
import { readRef, reconcileCommand, type ReconciliationReads } from './execution/reconciliation';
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

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function digits(value: unknown): string | undefined {
  const only = typeof value === 'string' ? value.replace(/\D/g, '') : '';
  return only.length ? only : undefined;
}

/**
 * Read-only search for a record an earlier attempt of a direct creation could have produced. A POST
 * creates the record with exactly the requested name (organizations, people), title (deals) or text
 * (tasks), so any such record created since the operation is reported as a possible effect, whatever
 * its other fields. Organizations also match by CNPJ and people by e-mail. Deals and tasks are listed
 * under their parent; organizations and people among the records created since the operation.
 * Only a complete listing with no candidate proves that nothing was created.
 */
async function findPossibleEffects(
  command: MutationCommand,
  operation: ExecutionOperation,
  reads: Pick<AgendorCrmClient, 'searchDeals' | 'listTasks' | 'searchOrganizations' | 'searchPeople'>,
): Promise<{ complete: boolean; refs: CrmMutationRef[] } | undefined> {
  if (!('payload' in command)) return;
  const payload = command.payload as Record<string, unknown>;
  const parent = directParent(command);
  const createdAtGt = new Date(operation.createdAt - EFFECT_WINDOW_MARGIN_MS).toISOString();
  let list: (page: number) => Promise<PagedResult<unknown>>;
  let kind: CrmMutationRef['kind'];
  let field: 'name' | 'title' | 'text';
  let alternate: ((item: Record<string, unknown>) => boolean) | undefined;
  if (command.kind === 'create_organization') {
    list = (page) => reads.searchOrganizations({ createdAtGt, page, perPage: 100 });
    kind = 'organization';
    field = 'name';
    const cnpj = digits(payload.cnpj);
    if (cnpj) alternate = (item) => digits(item.cnpj) === cnpj;
  } else if (command.kind === 'create_person') {
    list = (page) => reads.searchPeople({ createdAtGt, page, perPage: 100 });
    kind = 'person';
    field = 'name';
    const email = normalized(record(payload.contact)?.email);
    // Agendor reads the e-mail back under `contact.email` and, for some people, also at the top level.
    if (email)
      alternate = (item) => normalized(record(item.contact)?.email) === email || normalized(item.email) === email;
  } else if (command.kind === 'create_deal' && (parent?.kind === 'organization' || parent?.kind === 'person')) {
    const filter = parent.kind === 'organization' ? { organizationId: parent.id } : { personId: parent.id };
    list = (page) => reads.searchDeals({ ...filter, createdAtGt, page, perPage: 100 });
    kind = 'deal';
    field = 'title';
  } else if (command.kind === 'create_task' && parent && parent.kind !== 'task') {
    const filter =
      parent.kind === 'deal'
        ? { dealId: parent.id }
        : parent.kind === 'person'
          ? { personId: parent.id }
          : { organizationId: parent.id };
    // Agendor requires a date bound on task listings (`updatedDateGt`, at most 31 days back); a task
    // created since the bound was also updated since it.
    list = (page) => reads.listTasks({ ...filter, updatedDateGt: createdAtGt, page, perPage: 100 });
    kind = 'task';
    field = 'text';
  } else return;
  const expected = normalized(payload[field]);
  if (!expected) return;
  const refs: CrmMutationRef[] = [];
  for (let page = 1; page <= MAX_EFFECT_PAGES; page++) {
    const result = await list(page);
    for (const value of result.items) {
      const item = record(value);
      const id = item?.id;
      if (!item || typeof id !== 'number') return { complete: false, refs };
      if (normalized(item[field]) === expected || alternate?.(item)) refs.push({ kind, id });
    }
    if (!result.pageInfo.hasNext) return { complete: true, refs };
    if (result.pageInfo.nextPage !== page + 1) break;
  }
  return { complete: false, refs };
}

/**
 * An update (PUT) cannot duplicate a record, but resending it could overwrite a later edit. It is
 * resent only when the record does not show the requested fields and was last updated well before
 * the operation, so no earlier attempt (nor anyone since) changed it.
 */
async function checkUpdateEffect(
  command: MutationCommand,
  operation: ExecutionOperation,
  reads: ReconciliationReads,
): Promise<{ complete: boolean; refs: CrmMutationRef[] } | undefined> {
  if (!('target' in command) || !command.target || !('id' in command.target)) return;
  const target = command.target;
  const read = record(await readRef(target, reads));
  if (read?.id !== target.id) return { complete: false, refs: [] };
  const updatedAt = typeof read.updatedAt === 'string' ? Date.parse(read.updatedAt) : NaN;
  if (!Number.isFinite(updatedAt)) return;
  return updatedAt >= operation.createdAt - EFFECT_WINDOW_MARGIN_MS
    ? { complete: true, refs: [target] }
    : { complete: true, refs: [] };
}

/**
 * Retry a direct CRM write (`crm_create_*`, `crm_enrich_*`, `crm_update_*`) whose operation stopped in
 * review or with expired authorization, under the same operation, command and requestId. The write is
 * only sent again when no earlier attempt can have taken effect: the ledger proves it was never sent;
 * for a creation whose sends were never answered, a complete CRM listing finds no record with the
 * requested name/title/text; for an update, the record lacks the fields and was not updated since.
 * A write the CRM answered, or an update already visible, is reconciled by reads, never resent.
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
  let proven = ledger;
  if (sentBefore(ledger)) {
    if (ledger!.state === 'sending' && ledger!.nextAttemptAt > Date.now()) return stay(['DISPATCH_IN_PROGRESS']);
    const creation = command.kind.startsWith('create_');
    if (!creation) {
      // An update that already shows its fields is proven by reads and never resent.
      const result = await reconcileCommand(command.commandKey, { repository: repo, reads });
      if (result.state === 'confirmed') {
        const status = await repo.setOperationStatus(operationId, {
          operationId,
          state: 'applied',
          receipts: [],
          pendingReasons: [],
        });
        await repo.completeDirectOperation(operationId);
        return { ...status, retried: false };
      }
      proven = await repo.getExecutionCommand(command.commandKey);
    }
    const found = await (
      creation ? findPossibleEffects(command, operation, reads) : checkUpdateEffect(command, operation, reads)
    ).catch(() => ({ complete: false, refs: [] as CrmMutationRef[] }));
    if (!found) return stay(['RETRY_REQUIRES_PROOF_OF_NO_EFFECT']);
    if (found.refs.length) return stay(['UPSTREAM_EFFECT_POSSIBLE'], found.refs);
    if (!found.complete) return stay(['RETRY_EFFECT_CHECK_INCOMPLETE']);
    evidence = 'no_effect_found';
  }
  // Pin the ledger the proof was made against: a concurrent send or settlement aborts the retry.
  const expected = canonical([(await repo.getExecutionCommand(command.commandKey)) ?? null]);
  if (expected !== canonical([proven ?? null])) return stay(['STATE_CHANGED_BEFORE_DISPATCH']);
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
