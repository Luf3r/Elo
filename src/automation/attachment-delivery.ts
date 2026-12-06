import type { AuthContext } from '../auth';
import type { Env } from '../env';
import type { AttachmentResult } from '../shared/contracts/chat';
import { accountState } from './state/budget';

/** Formats an agent can interpret directly from the tool result. PDF stays unreadable until converted; audio
 * counts only through Agendor Chat's own transcription (`representation: 'upstream_transcription'`). */
export const AGENT_READABLE_ATTACHMENT_MIMES: readonly string[] = ['image/jpeg', 'image/png', 'text/plain'];

/** Records that this OAuth client received an attachment in full and in a readable form, so a later
 * analysis may declare it read. Returns false when nothing was recorded; delivery itself never fails. */
export async function recordAttachmentDelivery(
  env: Env,
  auth: AuthContext,
  result: AttachmentResult,
): Promise<boolean> {
  if (
    result.status !== 'available' ||
    !result.contentComplete ||
    !result.sha256 ||
    !result.mimeType ||
    !(
      AGENT_READABLE_ATTACHMENT_MIMES.includes(result.mimeType) ||
      (result.representation === 'upstream_transcription' && result.text !== undefined)
    ) ||
    (result.text === undefined && result.data === undefined) ||
    !auth.userId
  )
    return false;
  try {
    await accountState(env).recordAttachmentDelivery(
      { conversationId: result.conversationId, attachmentId: result.attachmentId, sha256: result.sha256 },
      { userId: auth.userId, clientId: auth.clientId },
    );
    return true;
  } catch {
    return false;
  }
}
