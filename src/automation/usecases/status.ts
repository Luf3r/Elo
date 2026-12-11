import { z } from 'zod';
import { parseInput } from '../../agendor/crm/schemas';
import { requireAutomationOperation } from '../../domain/authorization';
import { createAgendorCrmClient, INTERACTIVE_BUDGET_MAX_WAIT_MS } from '../clients';
import { reconcileCommand } from '../execution/reconciliation';
import { SafeError } from '../../shared/errors';
import { reconcileOperationInputSchema } from '../schemas';
import type { ExecutionCommand } from '../operations';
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
  if (
    !operation ||
    operation.input.authorization.actor.userId !== caller.userId ||
    operation.input.authorization.actor.clientId !== caller.clientId
  )
    return unavailable('Operation unavailable.');
  const workflow = await readWorkflow(ctx.repository, operation.input.basis.lease.workId);
  if (!workflow || (workflow.chatAccountId !== undefined && workflow.chatAccountId !== ctx.env.AGENDOR_CHAT_ACCOUNT_ID))
    return unavailable('Operation unavailable.');
  if (operation.status.state !== 'review')
    throw new SafeError('CONFLICT', 'Only an operation in review can be reconciled.', false, 409);
  const reads = reconciliationReads(ctx);
  const pending: string[] = [];
  for (const command of operation.input.authorization.plan.orderedCommands) {
    const ledger = await ctx.repository.getExecutionCommand(command.commandKey);
    // The operation stopped before reserving this command, so nothing was sent for it.
    if (!ledger) {
      pending.push('COMMAND_NOT_DISPATCHED');
      continue;
    }
    if (ledger.operationId !== operationId) {
      pending.push('COMMAND_OWNED_BY_OTHER_OPERATION');
      continue;
    }
    if (ledger.state === 'confirmed') continue;
    // Every attempt was rejected before sending: there is no CRM effect to look for.
    if (ledger.neverSent) {
      pending.push('COMMAND_NEVER_SENT');
      continue;
    }
    // A command never sent has no effect to prove; reading the CRM cannot attribute one to it.
    if (neverDispatched(ledger)) {
      pending.push('COMMAND_NOT_DISPATCHED');
      continue;
    }
    const result = await reconcileCommand(command.commandKey, { repository: ctx.repository, reads });
    if (result.state !== 'confirmed') pending.push(...result.reviewReasons);
  }
  if (pending.length) return { ...operation.status, reconciled: false, pendingReasons: [...new Set(pending)] };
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
  if (
    !operation ||
    operation.input.authorization.actor.userId !== caller.userId ||
    operation.input.authorization.actor.clientId !== caller.clientId
  )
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
