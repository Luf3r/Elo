import type { AgentAnalysis } from './schemas/analysis';
import type { PreparedWork } from './schemas/snapshot';

/** Attachments older than this window, never covered before, become a reviewer note instead of a blocker. */
export const RECENT_ATTACHMENT_MS = 30 * 24 * 60 * 60 * 1000;
export const ATTACHMENTS_NOT_READ = 'attachments_not_read';

export interface AttachmentCoverageInput {
  work: PreparedWork;
  analysis: AgentAnalysis;
  /** Attachments the server delivered in full to this OAuth client. */
  served: ReadonlySet<number>;
  /** Attachments already read in an earlier accepted analysis for this customer. */
  covered: ReadonlySet<number>;
  now: number;
}

export interface AttachmentCoverage {
  /** Work with `attachments_not_read` cleared when every required attachment is accounted for. */
  work: PreparedWork;
  reviewReasons: string[];
  /** Newly read attachments to remember as covered for this customer. */
  read: number[];
  /** Old, never-covered attachments the agent did not read; shown to reviewers, never blocking. */
  historical: number[];
  /** Recent optional attachments (images, documents) the agent did not read; shown to reviewers, never blocking. */
  optional: number[];
}

type SnapshotMessage = PreparedWork['snapshot']['conversations'][number]['messages'][number];

const fromCustomer = (m: SnapshotMessage) => m.direction === 'incoming' && m.private !== true;
const hasText = (m: SnapshotMessage) => (m.content ?? '').trim() !== '';

/** Audio (readable through Chat's own transcription) and attachments of unknown type must be read. Other
 * known types (images, documents, video) are optional, unless the customer sent them with no text and wrote
 * nothing afterwards: then the file may be the request itself. Unknown context stays required. */
function requiresReading(
  fileType: string | undefined,
  message: SnapshotMessage | undefined,
  messages: readonly SnapshotMessage[],
): boolean {
  if (fileType === undefined || fileType === 'audio' || !message) return true;
  if (!fromCustomer(message) || hasText(message)) return false;
  return !messages.some((later) => later.id > message.id && fromCustomer(later) && hasText(later));
}

/** The agent's claim that it read an attachment only counts when the server delivered that file to the same
 * client. Required recent attachments left unread keep the snapshot incomplete and unreadable ones need
 * review; optional ones become a reviewer note. Attachments of messages deleted in Chat are skipped. */
export function resolveAttachmentCoverage(input: AttachmentCoverageInput): AttachmentCoverage {
  const declared = new Map((input.analysis.attachments ?? []).map((a) => [a.attachmentId, a.outcome]));
  const reviewReasons = new Set<string>();
  const read: number[] = [];
  const historical: number[] = [];
  const optional: number[] = [];
  let missing = false;
  for (const conversation of input.work.snapshot.conversations) {
    const messages = new Map(conversation.messages.map((m) => [m.id, m]));
    for (const attachment of conversation.attachments) {
      if (input.covered.has(attachment.id)) continue;
      const message = attachment.messageId === undefined ? undefined : messages.get(attachment.messageId);
      if (message?.deleted === true) continue;
      const createdAt = message?.createdAt;
      const recent = createdAt === undefined || input.now - createdAt * 1000 <= RECENT_ATTACHMENT_MS;
      const outcome = declared.get(attachment.id);
      if (outcome === 'read' && input.served.has(attachment.id)) read.push(attachment.id);
      else if (outcome === 'read') reviewReasons.add('ATTACHMENT_READ_UNVERIFIED');
      else if (!recent) historical.push(attachment.id);
      else if (!requiresReading(attachment.fileType, message, conversation.messages)) optional.push(attachment.id);
      else if (outcome === 'unreadable') reviewReasons.add('ATTACHMENT_UNREADABLE');
      else missing = true;
    }
  }
  const work = structuredClone(input.work);
  if (!missing) {
    const missingReasons = work.coverage.missingReasons.filter((reason) => reason !== ATTACHMENTS_NOT_READ);
    work.coverage = { ...work.coverage, missingReasons, complete: work.coverage.complete || !missingReasons.length };
  }
  return { work, reviewReasons: [...reviewReasons], read, historical, optional };
}
