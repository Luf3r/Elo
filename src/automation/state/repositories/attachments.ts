import type { WorkLease } from '../../types';
import { EVIDENCE_RETENTION_MS } from './audit';

/** Delivery proof stays short: an agent must declare what it read within its own analysis cycle. */
export const ATTACHMENT_READ_RETENTION_MS = 24 * 60 * 60 * 1000;

export interface AttachmentDelivery {
  conversationId: number;
  attachmentId: number;
  sha256: string;
}

/** Records attachments delivered in full to an OAuth client and those covered by accepted analyses. */
export class AttachmentsRepository {
  constructor(private readonly storage: DurableObjectStorage) {}

  private get sql() {
    return this.storage.sql;
  }

  recordDelivery(delivery: AttachmentDelivery, owner: WorkLease['owner'], now = Date.now()): void {
    this.sql.exec(
      `INSERT INTO attachment_reads VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(attachment_id, user_id, client_id) DO UPDATE SET conversation_id = excluded.conversation_id, sha256 = excluded.sha256, expires_at = excluded.expires_at`,
      delivery.attachmentId,
      delivery.conversationId,
      owner.userId,
      owner.clientId,
      delivery.sha256,
      now + ATTACHMENT_READ_RETENTION_MS,
    );
  }

  /** Attachment IDs of the given conversations delivered in full to this owner and not yet expired. */
  deliveredTo(owner: WorkLease['owner'], conversationIds: number[], now = Date.now()): number[] {
    if (!conversationIds.length) return [];
    return this.sql
      .exec<{ attachment_id: number }>(
        `SELECT attachment_id FROM attachment_reads WHERE user_id = ? AND client_id = ? AND expires_at > ? AND conversation_id IN (${conversationIds.map(() => '?').join(', ')})`,
        owner.userId,
        owner.clientId,
        now,
        ...conversationIds,
      )
      .toArray()
      .map((row) => row.attachment_id);
  }

  coveredFor(customerId: string, now = Date.now()): number[] {
    return this.sql
      .exec<{ attachment_id: number }>(
        'SELECT attachment_id FROM attachment_coverage WHERE customer_id = ? AND expires_at > ?',
        customerId,
        now,
      )
      .toArray()
      .map((row) => row.attachment_id);
  }

  markCovered(customerId: string, attachmentIds: number[], now = Date.now()): void {
    this.storage.transactionSync(() => {
      for (const attachmentId of attachmentIds)
        this.sql.exec(
          'INSERT INTO attachment_coverage VALUES (?, ?, ?) ON CONFLICT(customer_id, attachment_id) DO UPDATE SET expires_at = excluded.expires_at',
          customerId,
          attachmentId,
          now + EVIDENCE_RETENTION_MS,
        );
    });
  }
}
