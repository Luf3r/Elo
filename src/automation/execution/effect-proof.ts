import type { AgendorCrmClient, CrmMutationRef, PagedResult } from '../../agendor/crm/types';
import type { MutationCommand } from '../types';
import type { AsyncRepository, ExecutionCommand, ExecutionOperation } from '../operations';
import { readRef, reconcileCommand, resolvedTarget, type ReconciliationReads } from './reconciliation';

/** Reads that prove whether an earlier attempt of a command reached the CRM. */
export type EffectReads = ReconciliationReads &
  Pick<AgendorCrmClient, 'searchDeals' | 'listTasks' | 'searchOrganizations' | 'searchPeople'>;

/** How a recovery knows that no earlier attempt reached the CRM. */
export type NoEffectEvidence = 'never_sent' | 'no_effect_found';
export type EffectProof =
  | { state: 'confirmed' }
  | { state: 'no_effect'; evidence: NoEffectEvidence }
  | { state: 'blocked'; reasons: string[]; possibleEffects?: CrmMutationRef[] };

const MAX_EFFECT_PAGES = 5;
/** Agendor stamps `createdAt` on its own clock; a wide margin keeps the search conservative. */
const EFFECT_WINDOW_MARGIN_MS = 3_600_000;

export function sentBefore(ledger: ExecutionCommand | undefined): boolean {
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
  parent: CrmMutationRef | undefined,
  operation: ExecutionOperation,
  reads: EffectReads,
): Promise<{ complete: boolean; refs: CrmMutationRef[] } | undefined> {
  if (!('payload' in command)) return;
  const payload = command.payload as Record<string, unknown>;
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
  target: CrmMutationRef,
  operation: ExecutionOperation,
  reads: ReconciliationReads,
): Promise<{ complete: boolean; refs: CrmMutationRef[] } | undefined> {
  const read = record(await readRef(target, reads));
  if (read?.id !== target.id) return { complete: false, refs: [] };
  const updatedAt = typeof read.updatedAt === 'string' ? Date.parse(read.updatedAt) : NaN;
  if (!Number.isFinite(updatedAt)) return;
  return updatedAt >= operation.createdAt - EFFECT_WINDOW_MARGIN_MS
    ? { complete: true, refs: [target] }
    : { complete: true, refs: [] };
}

/**
 * Decide, by CRM reads only, whether an unconfirmed command of an operation can have taken effect.
 * `confirmed` means reconciliation proved the write; `no_effect` that sending it again (or planning it
 * again) cannot duplicate or overwrite anything; `blocked` that a person must check first.
 */
export async function proveNoEffect(
  ledger: ExecutionCommand | undefined,
  operation: ExecutionOperation,
  deps: { repository: AsyncRepository; reads: EffectReads },
  options: { reconciled?: boolean } = {},
): Promise<EffectProof> {
  if (!sentBefore(ledger)) return { state: 'no_effect', evidence: 'never_sent' };
  const sent = ledger!;
  const { command } = sent;
  if (sent.state === 'sending' && sent.nextAttemptAt > Date.now())
    return { state: 'blocked', reasons: ['DISPATCH_IN_PROGRESS'] };
  const creation = command.kind.startsWith('create_');
  // The CRM answered with an id, or an update may already show its fields: prove it, never resend it.
  // `reconciled` says the caller already re-checked the command by reads and it did not confirm.
  if ((sent.receipt.crmRef || !creation) && !options.reconciled) {
    const result = await reconcileCommand(command.commandKey, deps);
    if (result.state === 'confirmed') return { state: 'confirmed' };
  }
  if (sent.receipt.crmRef) return { state: 'blocked', reasons: ['UPSTREAM_EFFECT_NOT_UNIQUELY_PROVEN'] };
  const target =
    'target' in command && command.target
      ? await resolvedTarget(command, operation.operationId, deps.repository).catch(() => undefined)
      : undefined;
  const found = await (
    creation
      ? findPossibleEffects(command, target, operation, deps.reads)
      : target
        ? checkUpdateEffect(target, operation, deps.reads)
        : Promise.resolve(undefined)
  ).catch(() => ({ complete: false, refs: [] as CrmMutationRef[] }));
  if (!found) return { state: 'blocked', reasons: ['RETRY_REQUIRES_PROOF_OF_NO_EFFECT'] };
  if (found.refs.length)
    return { state: 'blocked', reasons: ['UPSTREAM_EFFECT_POSSIBLE'], possibleEffects: found.refs };
  if (!found.complete) return { state: 'blocked', reasons: ['RETRY_EFFECT_CHECK_INCOMPLETE'] };
  return { state: 'no_effect', evidence: 'no_effect_found' };
}
