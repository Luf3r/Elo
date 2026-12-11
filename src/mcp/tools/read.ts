import type { Env } from '../../env';
import type { AuthContext } from '../../auth';
import { requireScope } from '../../auth';
import { jsonToolResult, errorToolResult } from '../result';
import { throwIfCancelled } from '../../shared/cancellation';
import { createAgendorCrmClient, INTERACTIVE_BUDGET_MAX_WAIT_MS } from '../../automation/clients';
import type { AgendorCrmClient } from '../../agendor/crm/types';
import { executeDirectCommand, type DirectToolName } from '../../automation/direct';
import { SafeError } from '../../shared/errors';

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
export async function executeCoordinatedWrite(
  env: Env,
  auth: AuthContext,
  name: DirectToolName,
  id: number,
  patch: Record<string, unknown>,
  toolSignal?: AbortSignal,
  requestSignal?: AbortSignal,
): Promise<ToolResult> {
  try {
    const signals = [toolSignal, requestSignal].filter((s): s is AbortSignal => s !== undefined);
    const signal = signals.length ? AbortSignal.any(signals) : undefined;
    const result = await executeDirectCommand(env, auth, name, { id, patch, requestId: crypto.randomUUID() }, signal);
    const receipt = result.receipts[0];
    // Queued means the write was never sent (shared budget or retry delay); the queue
    // applies it later with the same command, so repeating it would only duplicate work.
    if (result.state === 'queued')
      return jsonToolResult({
        id,
        updatedFields: Object.keys(patch),
        state: 'queued',
        operationId: result.operationId,
        message: 'Update queued by the shared request budget and will be applied automatically. Do not repeat it.',
      });
    if (result.state !== 'applied' || receipt?.state !== 'confirmed' || receipt.crmRef?.id !== id)
      throw new SafeError(
        'UPSTREAM_UNAVAILABLE',
        'Update requires reconciliation or review; do not blindly repeat it.',
        true,
        503,
      );
    return jsonToolResult({ id, updatedFields: Object.keys(patch) });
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
