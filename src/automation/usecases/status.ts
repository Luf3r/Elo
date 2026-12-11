import { z } from 'zod';
import { parseInput } from '../../agendor/crm/schemas';
import { requireAutomationOperation } from '../../domain/authorization';
import { createAgendorCrmClient, INTERACTIVE_BUDGET_MAX_WAIT_MS } from '../clients';
import { reconcileCommand } from '../execution/reconciliation';
import { SafeError } from '../../shared/errors';
import { reconcileOperationInputSchema } from '../schemas';
import { canonical, type ExecutionCommand } from '../operations';
import { proveNoEffect } from '../execution/effect-proof';
import type { CrmMutationRef } from '../../agendor/crm/types';
import { automationActor, readWorkflow, unavailable, type WorkflowContext } from './context';

const key = z.string().trim().min(1).max(200);

/** A command never claimed for sending (or only rejected before sending) has no CRM effect to read. */
function neverDispatched(ledger: ExecutionCommand | undefined): boolean {
  return !ledger || ledger.attempts === 0 || ['ready', 'retry'].includes(ledger.state);
}

/** Reconciliation reads wait for the shared budget like other interactive reads: an operation
 * with more commands than one budget window allows would otherwise always end deferred. */
function reconciliationReads(ctx: WorkflowContext) {
  return createAgendorCrmClient(ctx.env, { signal: ctx.signal, budgetWaitMs: INTERACTIVE_BUDGET_MAX_WAIT_MS });
}

export async function getStatus(ctx: WorkflowContext) {
  requireAutomationOperation(ctx.auth, 'status');
  const caller = automationActor(ctx.auth);
  return ctx.repository.getServiceStatus(caller);
}

/**
 * Re-check an operation that ended in review with CRM reads only. Only commands already sent are
 * reconciled; nothing is dispatched. When every command is proven, the operation is applied, its
 * review closes and the customer context is published.
 */
export async function reconcileOperation(ctx: WorkflowContext, raw: unknown) {
  requireAutomationOperation(ctx.auth, 'reconcileOperation');
  const { operationId } = parseInput(reconcileOperationInputSchema, raw);
  const caller = automationActor(ctx.auth);
  const operation = await ctx.repository.getOperation(operationId);
  // Operations belong to the person: another OAuth client of the same user (a reconnection) can
  // still read and reconcile them, by CRM reads only.
  if (!operation || operation.input.authorization.actor.userId !== caller.userId)
    return unavailable('Operation unavailable.');
  const workflow = await readWorkflow(ctx.repository, operation.input.basis.lease.workId);
  if (!workflow || (workflow.chatAccountId !== undefined && workflow.chatAccountId !== ctx.env.AGENDOR_CHAT_ACCOUNT_ID))
    return unavailable('Operation unavailable.');
  if (operation.status.state !== 'review')
    throw new SafeError('CONFLICT', 'Only an operation in review can be reconciled.', false, 409);
  const reads = reconciliationReads(ctx);
  const pending: string[] = [];
  const possibleEffects: CrmMutationRef[] = [];
  // Whether a command may have reached the CRM without proof either way: then nothing is released.
  let blocked = false;
  const commandKeys = operation.input.authorization.plan.orderedCommands.map((c) => c.commandKey);
  for (const commandKey of commandKeys) {
    const ledger = await ctx.repository.getExecutionCommand(commandKey);
    if (ledger && ledger.operationId !== operationId) {
      pending.push('COMMAND_OWNED_BY_OTHER_OPERATION');
      blocked = true;
      continue;
    }
    if (ledger?.state === 'confirmed') continue;
    if (ledger?.released) {
      pending.push('COMMANDS_RELEASED');
      continue;
    }
    // Every attempt was rejected before sending, or none was made: there is no CRM effect to look for.
    if (!ledger || ledger.neverSent || neverDispatched(ledger)) {
      pending.push(ledger?.neverSent ? 'COMMAND_NEVER_SENT' : 'COMMAND_NOT_DISPATCHED');
      continue;
    }
    const result = await reconcileCommand(commandKey, { repository: ctx.repository, reads });
    if (result.state === 'confirmed') continue;
    const proof = await proveNoEffect(
      await ctx.repository.getExecutionCommand(commandKey),
      operation,
      { repository: ctx.repository, reads },
      { reconciled: true },
    );
    if (proof.state === 'confirmed') continue;
    pending.push(...result.reviewReasons);
    if (proof.state === 'blocked') {
      blocked = true;
      pending.push(...proof.reasons);
      possibleEffects.push(...(proof.possibleEffects ?? []));
    }
  }
  // Every unconfirmed command is proven without effect. An automation operation cannot send again
  // (its authorization is gone), so it gives the commands up and the customer's next cycle plans them
  // again under the same keys. Direct writes are resumed with crm_retry_operation instead.
  if (pending.length && !blocked && !workflow.direct) {
    const expected = canonical(
      await Promise.all(commandKeys.map(async (key) => (await ctx.repository.getExecutionCommand(key)) ?? null)),
    );
    const released = await ctx.repository.releaseCommands(operationId, expected);
    await ctx.repository.recordOperationReleased(operationId, caller);
    const status = await ctx.repository.getOperation(operationId);
    return { ...status!.status, reconciled: false, released };
  }
  // A direct write proven without effect is not released: crm_retry_operation sends it again under
  // a fresh lease and authorization. Say so, since the read-only reasons alone suggest a dead end.
  if (pending.length && !blocked && workflow.direct) pending.push('RETRY_AVAILABLE');
  if (pending.length)
    return {
      ...operation.status,
      reconciled: false,
      pendingReasons: [...new Set(pending)],
      ...(possibleEffects.length ? { possibleEffects } : {}),
    };
  const status = await ctx.repository.setOperationStatus(operationId, {
    operationId,
    state: 'applied',
    receipts: [],
    pendingReasons: [],
  });
  if (status.state !== 'applied') return { ...status, reconciled: false };
  await ctx.repository.recordOperationReconciled(operationId, caller);
  // A newer preparation for the same customer discards the unpublished projection; the next
  // analysis then publishes the context from current evidence.
  const contextPublished = await ctx.repository.publishOperationContext(operationId).catch(() => false);
  return { ...status, reconciled: true, contextPublished };
}

export async function getOperation(ctx: WorkflowContext, raw: string) {
  requireAutomationOperation(ctx.auth, 'operation');
  const id = parseInput(key, raw);
  const caller = automationActor(ctx.auth);
  const operation = await ctx.repository.getOperation(id);
  // Operations belong to the person: another OAuth client of the same user (a reconnection) can
  // still read and reconcile them, by CRM reads only.
  if (!operation || operation.input.authorization.actor.userId !== caller.userId)
    return unavailable('Operation unavailable.');
  const workflow = await readWorkflow(ctx.repository, operation.input.basis.lease.workId);
  if (!workflow || (workflow.chatAccountId !== undefined && workflow.chatAccountId !== ctx.env.AGENDOR_CHAT_ACCOUNT_ID))
    return unavailable('Operation unavailable.');
  if (operation.status.state !== 'uncertain') return operation.status;
  const reads = reconciliationReads(ctx);
  const results = [];
  let undispatched = false;
  for (const command of operation.input.authorization.plan.orderedCommands) {
    const ledger = await ctx.repository.getExecutionCommand(command.commandKey);
    // Only commands already sent can have an effect to prove. The rest are left to the queue,
    // which dispatches them once the commands before them are confirmed.
    if (!ledger || (ledger.operationId === id && ledger.state !== 'confirmed' && neverDispatched(ledger))) {
      undispatched = true;
      continue;
    }
    results.push(await reconcileCommand(command.commandKey, { repository: ctx.repository, reads }));
  }
  const pending = results.flatMap((r) => (r.state === 'confirmed' ? [] : r.reviewReasons));
  const status = await ctx.repository.setOperationStatus(id, {
    operationId: id,
    state: results.some((r) => r.state === 'review')
      ? 'review'
      : results.some((r) => r.state !== 'confirmed')
        ? 'uncertain'
        : undispatched
          ? 'queued'
          : 'applied',
    receipts: [],
    pendingReasons: [...new Set(pending)].slice(0, 100),
  });
  if (status.state === 'applied') await ctx.repository.publishOperationContext(id);
  else if (status.state === 'review') await ctx.repository.completeDirectOperation(id);
  return status;
}
