import { canonical } from '../../../shared/canonical';
import type { ExecutionCommand, OperationsStore } from '../../operations';
import type { CommandsDeps } from './commands';

/**
 * Give up the unconfirmed commands of an automation operation in review after they were proven
 * without CRM effect, so the next cycle of the customer can plan them again under the same keys.
 * `expected` pins the ledgers the proof was made against. Nothing is sent to the CRM. Runs inside
 * the caller's storage transaction.
 */
export function releaseCommands(
  sql: SqlStorage,
  store: OperationsStore,
  deps: Pick<CommandsDeps, 'getWorkflow' | 'closeOperationReview'>,
  operationId: string,
  expected: string,
): string[] {
  const operation = store.getOperation(operationId);
  if (!operation || operation.status.state !== 'review') throw Error('OPERATION_NOT_RELEASABLE');
  if (deps.getWorkflow(operation.input.basis.lease.workId)?.direct) throw Error('OPERATION_NOT_RELEASABLE');
  const keys = operation.input.authorization.plan.orderedCommands.map((c) => c.commandKey);
  const ledgers = keys.map((key) => store.getExecutionCommand(key) ?? null);
  if (canonical(ledgers) !== expected) throw Error('STATE_CHANGED_BEFORE_DISPATCH');
  const released: string[] = [];
  for (const ledger of ledgers) {
    if (!ledger || ledger.operationId !== operationId || ledger.state === 'confirmed' || ledger.released) continue;
    const record: ExecutionCommand = { ...ledger, released: true };
    delete record.token;
    sql.exec(
      'UPDATE execution_commands SET data = ? WHERE command_key = ?',
      JSON.stringify(record),
      ledger.command.commandKey,
    );
    sql.exec(
      "UPDATE commands SET state = 'released', version = version + 1 WHERE command_key = ? AND operation_id = ?",
      ledger.command.commandKey,
      operationId,
    );
    released.push(ledger.command.commandKey);
  }
  store.setOperationStatus(operationId, {
    operationId,
    state: 'review',
    receipts: [],
    pendingReasons: ['COMMANDS_RELEASED'],
  });
  deps.closeOperationReview(operationId);
  return released;
}
