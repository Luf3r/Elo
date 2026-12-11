import type { AgendorCrmClient, CrmMutationRef } from '../../agendor/crm/types';
import type { MutationCommand, OperationReceipt, ReconciliationResult } from '../types';
import type { AsyncRepository, ExecutionCommand } from '../operations';
import { canonical } from '../operations';
import { readBackView } from './read-back';

export type ReconciliationReads = Pick<AgendorCrmClient, 'getOrganization' | 'getPerson' | 'getDeal' | 'getTask'> &
  Partial<Pick<AgendorCrmClient, 'searchOrganizations' | 'searchPeople' | 'searchDeals' | 'listTasks'>>;
export interface ReconciliationDeps {
  repository: AsyncRepository;
  reads: ReconciliationReads;
}
export async function resolvedTarget(
  command: MutationCommand,
  operationId: string,
  repository: AsyncRepository,
): Promise<CrmMutationRef | undefined> {
  if (!('target' in command) || !command.target) return;
  if ('id' in command.target) return command.target;
  const parent = await repository.getExecutionCommand(command.target.commandKey);
  if (
    !command.dependencies.includes(command.target.commandKey) ||
    parent?.operationId !== operationId ||
    parent.state !== 'confirmed' ||
    parent.receipt.crmRef?.kind !== command.target.kind
  )
    throw Error('DEPENDENCY_NOT_CONFIRMED');
  return parent.receipt.crmRef;
}
export async function desiredFields(
  command: MutationCommand,
  operationId: string,
  repository: AsyncRepository,
): Promise<Record<string, unknown>> {
  const record: Record<string, unknown> = { ...('payload' in command ? command.payload : command.patch) };
  if (command.kind === 'create_person' && command.target)
    record.organization = (await resolvedTarget(command, operationId, repository))?.id;
  return record;
}
function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
function sameInstant(value: unknown, expected: string): boolean {
  return typeof value === 'string' && ISO_DATE_TIME.test(value) && Date.parse(value) === Date.parse(expected);
}
function sortedIds(value: unknown): string | undefined {
  return Array.isArray(value) && value.every((v) => typeof v === 'number')
    ? canonical([...value].sort((a, b) => a - b))
    : undefined;
}
/** Custom fields are written as `[{ id, value }]` and read (with `withCustomFields`) as `{ [key]: value }`. */
function customFieldsMatch(value: unknown, expected: unknown[]): boolean {
  const read = object(value);
  if (!read) return canonical(value) === canonical(expected);
  return expected.every((entry) => {
    const field = object(entry);
    return (
      typeof field?.id === 'string' &&
      Object.hasOwn(read, field.id) &&
      canonical(read[field.id]) === canonical(field.value)
    );
  });
}
function fieldsMatch(actual: Record<string, unknown> | undefined, desired: Record<string, unknown>): boolean {
  if (!actual) return false;
  return Object.entries(desired)
    .filter(([key]) => key !== 'checkRequiredFields')
    .every(([key, expected]) => {
      const value = actual[key];
      if (key === 'customFields' && Array.isArray(expected)) return customFieldsMatch(value, expected);
      if (object(expected)) return fieldsMatch(object(value), expected as Record<string, unknown>);
      if (typeof expected === 'number' && object(value)?.id === expected) return true;
      if (typeof expected === 'string' && ISO_DATE_TIME.test(expected)) return sameInstant(value, expected);
      const ids = sortedIds(expected);
      if (ids !== undefined && Array.isArray(value)) return sortedIds(value) === ids;
      return canonical(value) === canonical(expected);
    });
}
/** Compare requested fields only, against the Agendor read shape. Unknown/missing fields are never confirmation. */
export function matchesFields(record: unknown, desired: Record<string, unknown>): boolean {
  return fieldsMatch(object(readBackView(record)), desired);
}
/**
 * Agendor writes a stage as `{ funnel, dealStage }` (funnel id and stage sequence) but reads it back
 * nested as `dealStage: { id, sequence, funnel: { id } }`. Only that read shape confirms the change.
 * Without a funnel, Agendor moves the deal inside its current funnel, so only the sequence is checked.
 */
export function matchesStage(record: unknown, desired: Record<string, unknown>): boolean {
  const stage = object(object(record)?.dealStage);
  return (
    typeof desired.dealStage === 'number' &&
    stage?.sequence === desired.dealStage &&
    (desired.funnel === undefined ||
      (typeof desired.funnel === 'number' && object(stage.funnel)?.id === desired.funnel))
  );
}
const DEAL_STATUS_IDS = { ongoing: 1, won: 2, lost: 3 } as const;
/**
 * Agendor writes a status as `dealStatusText` and reads it back as `dealStatus: { id }` (1 ongoing,
 * 2 won, 3 lost), with `wonAt`/`lostAt` stamped by Agendor, `lossReason: { id, description }` and
 * `endTime` at the start of the closing day. Only that read shape confirms the change.
 */
export function matchesStatus(record: unknown, desired: Record<string, unknown>): boolean {
  const read = object(record);
  const status = desired.status as keyof typeof DEAL_STATUS_IDS | undefined;
  if (!read || !status || !(status in DEAL_STATUS_IDS)) return false;
  if (object(read.dealStatus)?.id !== DEAL_STATUS_IDS[status]) return false;
  const stamped = (value: unknown) => typeof value === 'string' && ISO_DATE_TIME.test(value);
  if (status === 'won' && !stamped(read.wonAt)) return false;
  if (status === 'lost' && !stamped(read.lostAt)) return false;
  const loss = object(desired.lossReason);
  if (loss) {
    const readLoss = object(read.lossReason);
    if (readLoss?.id !== loss.id) return false;
    if (loss.description !== undefined && readLoss?.description !== loss.description) return false;
  }
  if (typeof desired.endDate === 'string')
    return typeof read.endTime === 'string' && read.endTime.slice(0, 10) === desired.endDate;
  return true;
}
export async function readRef(
  ref: CrmMutationRef,
  reads: ReconciliationReads,
  options: { withCustomFields?: boolean } = {},
): Promise<unknown> {
  const custom = options.withCustomFields ? [{ withCustomFields: true }] : [];
  switch (ref.kind) {
    case 'organization':
      return reads.getOrganization(ref.id, ...custom);
    case 'person':
      return reads.getPerson(ref.id, ...custom);
    case 'deal':
      return reads.getDeal(ref.id, ...custom);
    case 'task':
      return reads.getTask(ref.id);
  }
}
export async function checkedReceipt(
  ledger: ExecutionCommand,
  ref: CrmMutationRef,
  deps: ReconciliationDeps,
): Promise<OperationReceipt | undefined> {
  const expectedKind =
    ledger.command.kind.startsWith('legacy_') &&
    'target' in ledger.command &&
    ledger.command.target &&
    'id' in ledger.command.target
      ? ledger.command.target.kind
      : ledger.command.kind === 'change_stage'
        ? 'deal'
        : ledger.command.kind === 'update_task'
          ? 'task'
          : ledger.command.kind.split('_')[1];
  if (ref.kind !== expectedKind) return;
  const desired = await desiredFields(ledger.command, ledger.operationId, deps.repository);
  const record = await readRef(ref, deps.reads, { withCustomFields: desired.customFields !== undefined });
  const data = object(record);
  const matches =
    ledger.command.kind === 'change_stage' || ledger.command.kind === 'legacy_update_stage'
      ? matchesStage(record, desired)
      : ledger.command.kind === 'legacy_update_status'
        ? matchesStatus(record, desired)
        : matchesFields(record, desired);
  if (data?.id !== ref.id || !matches) return;
  return {
    operationId: ledger.operationId,
    commandKey: ledger.command.commandKey,
    state: 'confirmed',
    crmRef: ref,
    updatedFields: Object.keys(desired),
    checkedAt: new Date().toISOString(),
  };
}

/** Reconciliation performs GETs only, even after operational authorization ends.
 * A name or title alone cannot attribute a record to an uncertain POST. */
export async function reconcileCommand(commandKey: string, deps: ReconciliationDeps): Promise<ReconciliationResult> {
  const ledger = await deps.repository.getExecutionCommand(commandKey);
  if (!ledger) return { state: 'review', reviewReasons: ['COMMAND_UNAVAILABLE'] };
  if (ledger.state === 'confirmed') return { state: 'confirmed', receipt: ledger.receipt };
  const expected = canonical(ledger);
  let receipt: OperationReceipt | undefined;
  try {
    let ref = ledger.receipt.crmRef;
    if (!ref && 'target' in ledger.command && !ledger.command.kind.startsWith('create_'))
      ref = await resolvedTarget(ledger.command, ledger.operationId, deps.repository);
    if (!ref) {
      const command = ledger.command;
      const desired = await desiredFields(command, ledger.operationId, deps.repository);
      const email = object(desired.contact)?.email;
      const strongCnpj = typeof desired.cnpj === 'string' && desired.cnpj.replace(/\D/g, '').length === 14;
      const strongEmail = typeof email === 'string';
      const query =
        command.kind === 'create_organization' && strongCnpj && deps.reads.searchOrganizations
          ? (page: number) => deps.reads.searchOrganizations!({ cnpj: desired.cnpj as string, page, perPage: 100 })
          : command.kind === 'create_person' && strongEmail && deps.reads.searchPeople
            ? (page: number) => deps.reads.searchPeople!({ email, page, perPage: 100 })
            : undefined;
      const matches: CrmMutationRef[] = [];
      let complete = false;
      if (query)
        for (let page = 1; page <= 5; page++) {
          const result = await query(page);
          for (const item of result.items) {
            const record = object(item);
            const id = record?.id;
            if (
              typeof id === 'number' &&
              Number.isSafeInteger(id) &&
              id > 0 &&
              matchesFields(item, desired) &&
              !matches.some((m) => m.id === id)
            )
              matches.push({ kind: command.kind === 'create_organization' ? 'organization' : 'person', id });
          }
          if (!result.pageInfo.hasNext) {
            complete = true;
            break;
          }
          if (result.pageInfo.nextPage !== page + 1) break;
        }
      if (complete && matches.length === 1) ref = matches[0];
    }
    if (ref) receipt = await checkedReceipt(ledger, ref, deps);
  } catch {
    return { state: 'uncertain', reviewReasons: ['RECONCILIATION_READ_DEFERRED'] };
  }
  if (receipt) {
    if (await deps.repository.settleReconciliation(commandKey, expected, receipt))
      return { state: 'confirmed', receipt };
    return { state: 'uncertain', reviewReasons: ['RECONCILIATION_RACED'] };
  }
  await deps.repository.settleReconciliation(commandKey, expected, { ...ledger.receipt, state: 'review' });
  return { state: 'review', reviewReasons: ['UPSTREAM_EFFECT_NOT_UNIQUELY_PROVEN'] };
}
