import { z } from 'zod';
import type { Env } from '../env';
import { requireCapabilities, type AuthContext } from '../auth';
import { TENANT_ACCOUNT_KEY } from '../app/config/tenant';
import { SafeError } from '../shared/errors';
import { throwIfCancelled } from '../shared/cancellation';
import { parseInput } from '../agendor/crm/schemas';
import type { CrmMutationRef } from '../agendor/crm/types';
import { createAgendorCrmClient, INTERACTIVE_BUDGET_MAX_WAIT_MS } from './clients';
import { accountState } from './state/budget';
import { automationActor, persistWorkflow, readWorkflow } from './service';
import { unavailable } from './usecases/context';
import { canonical } from './operations';
import { resumeOperation } from './execution/executor';
import { proveNoEffect, type NoEffectEvidence } from './execution/effect-proof';
import { authorizedPlanSchema, catalogSnapshotSchema, syncPlanSchema } from './schemas';
import { readJson } from '../shared/json';
import { directExecutionDeps, settleDirectResult } from './direct';
import type { OperationStatus } from './types';

export const retryOperationInputSchema = z.strictObject({ operationId: z.string().trim().min(1).max(200) });

/** How the retry knows that no earlier attempt reached the CRM. */
export type RetryEvidence = NoEffectEvidence;
export type RetryResult = OperationStatus & {
  retried: boolean;
  evidence?: RetryEvidence;
  /** Records that may be the effect of an earlier attempt; the operator must check them. */
  possibleEffects?: CrmMutationRef[];
};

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
  // The same person may recover an operation from another OAuth client: reconnecting a connector
  // registers a new client, which would otherwise strand every operation of the old one.
  if (!operation || operation.input.authorization.actor.userId !== caller.userId)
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
  const proof = await proveNoEffect(ledger, operation, { repository: repo, reads });
  if (proof.state === 'confirmed') {
    const status = await repo.setOperationStatus(operationId, {
      operationId,
      state: 'applied',
      receipts: [],
      pendingReasons: [],
    });
    await repo.completeDirectOperation(operationId);
    return { ...status, retried: false };
  }
  if (proof.state === 'blocked') return stay(proof.reasons, proof.possibleEffects);
  const evidence = proof.evidence;
  // Reconciliation may have settled the ledger while proving; the proof holds for its state now.
  const proven = await repo.getExecutionCommand(command.commandKey);
  if (proven?.state === 'confirmed') return stay(['STATE_CHANGED_BEFORE_DISPATCH']);
  // Pin the ledger the proof was made against: a concurrent send or settlement aborts the retry.
  const expected = canonical([(await repo.getExecutionCommand(command.commandKey)) ?? null]);
  if (expected !== canonical([proven ?? null])) return stay(['STATE_CHANGED_BEFORE_DISPATCH']);
  throwIfCancelled(signal);
  // A fresh work (lease, snapshot and plan) for this attempt, built as the first call built them, so
  // every dispatch guard (fence, plan, basis, authorization) checks the retry like a new direct write.
  // It belongs to the caller, who may be the same person on another OAuth client (a reconnection).
  const lease = await repo.reserveWork({
    requestId: `direct-retry:${operationId}:${crypto.randomUUID()}`,
    target: workflow.lease.target,
    mode: 'apply',
    actor: caller,
    payloadDigest: direct.digest,
  });
  const previous = operation.input.basis;
  const basis = {
    lease,
    customerId: previous.customerId,
    snapshotVersion: 1,
    contextVersion: previous.contextVersion,
    catalogVersion: previous.catalogVersion,
  };
  const source = command.sourceRefs[0]!;
  await persistWorkflow(repo, {
    ...workflow,
    revision: 0,
    lease,
    basis,
    continuation: crypto.randomUUID(),
  });
  await repo.installSnapshot(lease, {
    workId: lease.workId,
    snapshotVersion: 1,
    contextVersion: basis.contextVersion,
    catalogVersion: basis.catalogVersion,
    readAt: new Date().toISOString(),
    sources: [source],
    messages: [],
    records: [],
    coverage: { complete: true, pagesRead: 0, missingReasons: [] },
  });
  const plan = syncPlanSchema.parse({
    ...operation.input.authorization.plan,
    planId: 'direct-plan:' + lease.workId,
    workId: lease.workId,
    version: 1,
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
