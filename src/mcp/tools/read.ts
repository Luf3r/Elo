import type { Env } from '../../env';
import type { AuthContext } from '../../auth';
import { requireScope } from '../../auth';
import { jsonToolResult, errorToolResult } from '../result';
import { throwIfCancelled } from '../../shared/cancellation';
import { createAgendorCrmClient, INTERACTIVE_BUDGET_MAX_WAIT_MS } from '../../automation/clients';
import type { AgendorCrmClient } from '../../agendor/crm/types';
import { executeDirectCommand, type DirectToolName } from '../../automation/direct';
import type { OperationStatus } from '../../automation/types';

export const readAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};
export const writeAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: true,
};
/** What the caller does next with an operation that did not end applied. */
function recovery(status: OperationStatus): string {
  if (status.state === 'queued') return 'automation_get_operation';
  if (status.state === 'uncertain') return 'automation_reconcile_operation';
  return 'crm_retry_operation';
}
/**
 * Explicit CRM updates run as one direct command. Every answer names the operation, its requestId,
 * command receipts and pending reasons, so an update that did not end applied can be followed with
 * automation_get_operation, automation_reconcile_operation or crm_retry_operation, never by repeating it.
 */
export async function executeCoordinatedWrite(
  env: Env,
  auth: AuthContext,
  name: DirectToolName,
  id: number,
  patch: Record<string, unknown>,
  toolSignal?: AbortSignal,
  requestSignal?: AbortSignal,
  explicitRequestId?: string,
): Promise<ToolResult> {
  try {
    const signals = [toolSignal, requestSignal].filter((s): s is AbortSignal => s !== undefined);
    const signal = signals.length ? AbortSignal.any(signals) : undefined;
    const requestId = explicitRequestId ?? crypto.randomUUID();
    const result = await executeDirectCommand(env, auth, name, { id, patch, requestId }, signal);
    const receipt = result.receipts[0];
    const operation = {
      id,
      updatedFields: Object.keys(patch).filter((key) => key !== 'checkRequiredFields'),
      operationId: result.operationId,
      requestId,
      state: result.state,
      receipts: result.receipts,
      pendingReasons: result.pendingReasons,
    };
    if (result.state === 'applied' && receipt?.state === 'confirmed' && receipt.crmRef?.id === id)
      return jsonToolResult(operation);
    // Queued means the write was never sent (shared budget or retry delay); the queue
    // applies it later with the same command, so repeating it would only duplicate work.
    if (result.state === 'queued')
      return jsonToolResult({
        ...operation,
        recovery: recovery(result),
        message: 'Update queued by the shared request budget and will be applied automatically. Do not repeat it.',
      });
    const refused = result.pendingReasons.includes('UPSTREAM_REJECTED');
    const required = result.pendingReasons.filter((reason) => reason.startsWith('REQUIRED_FIELD:'));
    const error = refused
      ? {
          code: 'UPSTREAM_REJECTED',
          message: required.length
            ? `Agendor refused the update and nothing was changed: it reports required fields as empty (${required.map((r) => r.slice(15)).join(', ')}). Fill them and use crm_retry_operation with this operationId; if they are already filled, send a new call with patch.checkRequiredFields false.`
            : 'Agendor refused the update and nothing was changed (invalid value, missing required field for the target stage or status, or no permission). Fix the cause, then use crm_retry_operation with this operationId.',
          retryable: false,
          status: 422,
        }
      : {
          code: 'UPSTREAM_UNAVAILABLE',
          message:
            result.state === 'uncertain'
              ? 'The update was sent but its effect is not confirmed; do not repeat it. Use automation_reconcile_operation with this operationId.'
              : 'Update requires reconciliation or review; do not blindly repeat it. Use crm_retry_operation with this operationId.',
          retryable: false,
          status: 503,
        };
    return { ...jsonToolResult({ error, operation: { ...operation, recovery: recovery(result) } }), isError: true };
  } catch (error) {
    return errorToolResult(error);
  }
}
type ToolResult = ReturnType<typeof jsonToolResult> & { isError?: boolean; _meta?: Record<string, unknown> };
export async function executeRead(
  env: Env,
  auth: AuthContext,
  read: (client: AgendorCrmClient) => Promise<unknown>,
  toolSignal?: AbortSignal,
  requestSignal?: AbortSignal,
): Promise<ToolResult> {
  const signals = [toolSignal, requestSignal].filter((s): s is AbortSignal => s !== undefined);
  const signal = signals.length ? AbortSignal.any(signals) : undefined;
  try {
    requireScope(auth, 'crm:read');
    throwIfCancelled(signal);
    return jsonToolResult(
      await read(createAgendorCrmClient(env, { signal, budgetWaitMs: INTERACTIVE_BUDGET_MAX_WAIT_MS })),
    );
  } catch (error) {
    return errorToolResult(error);
  }
}
export async function executeWrite(
  env: Env,
  auth: AuthContext,
  write: (client: AgendorCrmClient) => Promise<unknown>,
  toolSignal?: AbortSignal,
  requestSignal?: AbortSignal,
): Promise<ToolResult> {
  const signals = [toolSignal, requestSignal].filter((s): s is AbortSignal => s !== undefined);
  const signal = signals.length ? AbortSignal.any(signals) : undefined;
  try {
    requireScope(auth, 'crm:write');
    throwIfCancelled(signal);
    return jsonToolResult(await write(createAgendorCrmClient(env, { signal })));
  } catch (error) {
    return errorToolResult(error);
  }
}
