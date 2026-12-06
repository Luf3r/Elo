import { readJson } from '../../../shared/json';
import { closureRecordSchema, type ClosureRecord, type ListClosuresInput } from '../../schemas/operations';
import type { WorkLease } from '../../types';
import { EVIDENCE_RETENTION_MS } from './audit';

/** Records work closed as not a customer, readable only by the OAuth actor that owned the work. */
export class ClosuresRepository {
  constructor(private readonly storage: DurableObjectStorage) {}

  private get sql() {
    return this.storage.sql;
  }

  record(record: ClosureRecord, owner: WorkLease['owner'], now = Date.now()): void {
    const valid = closureRecordSchema.parse(record);
    this.sql.exec(
      `INSERT INTO closures VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(work_id) DO UPDATE SET closed_at = excluded.closed_at, user_id = excluded.user_id, client_id = excluded.client_id, expires_at = excluded.expires_at, data = excluded.data`,
      valid.workId,
      now,
      owner.userId,
      owner.clientId,
      now + EVIDENCE_RETENTION_MS,
      JSON.stringify(valid),
    );
  }

  list(input: ListClosuresInput, owner: WorkLease['owner'], now = Date.now()) {
    type Row = { work_id: string; closed_at: number; data: string };
    const anchor = input.cursor
      ? this.sql
          .exec<{ closed_at: number }>(
            'SELECT closed_at FROM closures WHERE user_id = ? AND client_id = ? AND work_id = ?',
            owner.userId,
            owner.clientId,
            input.cursor,
          )
          .toArray()[0]
      : undefined;
    if (input.cursor && !anchor) return { closures: [] };
    const rows = anchor
      ? this.sql
          .exec<Row>(
            'SELECT work_id, closed_at, data FROM closures WHERE user_id = ? AND client_id = ? AND expires_at > ? AND (closed_at < ? OR (closed_at = ? AND work_id < ?)) ORDER BY closed_at DESC, work_id DESC LIMIT ?',
            owner.userId,
            owner.clientId,
            now,
            anchor.closed_at,
            anchor.closed_at,
            input.cursor,
            input.limit + 1,
          )
          .toArray()
      : this.sql
          .exec<Row>(
            'SELECT work_id, closed_at, data FROM closures WHERE user_id = ? AND client_id = ? AND expires_at > ? ORDER BY closed_at DESC, work_id DESC LIMIT ?',
            owner.userId,
            owner.clientId,
            now,
            input.limit + 1,
          )
          .toArray();
    const closures = rows.slice(0, input.limit).map((row) => readJson(closureRecordSchema, row.data, 'closures.data'));
    return { closures, ...(rows.length > input.limit ? { cursor: closures.at(-1)!.workId } : {}) };
  }
}
