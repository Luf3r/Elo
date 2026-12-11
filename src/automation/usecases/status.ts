import { z } from 'zod';
import { parseInput } from '../../agendor/crm/schemas';
import { requireAutomationOperation } from '../../domain/authorization';
import { createAgendorCrmClient } from '../clients';
import { reconcileCommand } from '../execution/reconciliation';
import { SafeError } from '../../shared/errors';
import { reconcileOperationInputSchema } from '../schemas';
import { automationActor, readWorkflow, unavailable, type WorkflowContext } from './context';

const key = z.string().trim().min(1).max(200);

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
  const reads = createAgendorCrmClient(ctx.env, { signal: ctx.signal });
  const pending: string[] = [];
  for (const command of operation.input.authorization.plan.orderedCommands) {
    const ledger = await ctx.repository.getExecutionCommand(command.commandKey);
    if (ledger?.operationId !== operationId) {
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
    if (ledger.attempts === 0 || !['review', 'uncertain', 'sending'].includes(ledger.state)) {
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
  const reads = createAgendorCrmClient(ctx.env, { signal: ctx.signal });
  const results = [];
  for (const command of operation.input.authorization.plan.orderedCommands)
    results.push(await reconcileCommand(command.commandKey, { repository: ctx.repository, reads }));
  const pending = results.flatMap((r) => (r.state === 'confirmed' ? [] : r.reviewReasons));
  const status = await ctx.repository.setOperationStatus(id, {
    operationId: id,
    state: results.every((r) => r.state === 'confirmed')
      ? 'applied'
      : results.some((r) => r.state === 'review')
        ? 'review'
        : 'uncertain',
    receipts: [],
    pendingReasons: [...new Set(pending)].slice(0, 100),
  });
  if (status.state === 'applied') await ctx.repository.publishOperationContext(id);
  return status;
}
