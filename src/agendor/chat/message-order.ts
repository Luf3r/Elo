import { SafeError } from '../../shared/errors';

export const MESSAGE_PAGE_SIZE = 100;
/** Largest accepted gap, in seconds, between an id and the timestamp order of the Chat API. */
export const MESSAGE_ORDER_SKEW_SECONDS = 60;

interface OrderedMessage {
  id: number;
  createdAt?: number;
}

/** Largest drop below the latest timestamp seen so far, walking the messages in the given order. */
function lag(order: OrderedMessage[]): number {
  let latest = -Infinity;
  let largest = 0;
  for (const { createdAt } of order) {
    largest = Math.max(largest, latest - createdAt!);
    latest = Math.max(latest, createdAt!);
  }
  return largest;
}

const cursorError = () => new SafeError('UPSTREAM_INVALID_RESPONSE', 'Chat message cursor did not advance.', false);

/**
 * Validate one `messages?after=` page and choose the next cursor.
 *
 * Agendor Chat filters by `id > after` but sorts by `created_at`. Messages stored almost together,
 * such as an assignment activity and the reply that triggered it, may come with ids out of order
 * (conversation 1358: both in the same second). Inversions of up to `MESSAGE_ORDER_SKEW_SECONDS` are accepted
 * and the page is returned sorted by id. Larger inversions, inversions without timestamps, repeated
 * ids and ids at or before the cursor still fail closed.
 *
 * A full page stops somewhere in time, and an unread message from its last
 * `MESSAGE_ORDER_SKEW_SECONDS` may have a smaller id than the ones returned. The next cursor therefore
 * stops before that window (callers deduplicate by id). A full page that fits in the window cannot
 * advance and fails closed.
 */
export function orderMessagePage<T extends OrderedMessage>(
  messages: T[],
  after: number,
): { messages: T[]; nextAfter?: number } {
  if (messages.some((message) => message.id <= after)) throw cursorError();
  if (new Set(messages.map((message) => message.id)).size !== messages.length) throw cursorError();
  const timed = messages.every((message) => message.createdAt !== undefined);
  const sorted = [...messages].sort((a, b) => a.id - b.id);
  const reordered = sorted.some((message, index) => message !== messages[index]);
  if (reordered && !timed) throw cursorError();
  // Upstream order may only tie in time; id order may lag the latest timestamp by the skew window.
  if (timed && (lag(messages) > 0 || lag(sorted) > MESSAGE_ORDER_SKEW_SECONDS)) throw cursorError();
  if (messages.length < MESSAGE_PAGE_SIZE) return { messages: sorted };
  if (!timed) return { messages: sorted, nextAfter: sorted.at(-1)!.id };
  const windowStart = Math.max(...messages.map((m) => m.createdAt!)) - MESSAGE_ORDER_SKEW_SECONDS;
  const before = messages.filter((m) => m.createdAt! < windowStart).map((m) => m.id);
  if (!before.length) throw cursorError();
  return { messages: sorted, nextAfter: Math.max(...before) };
}
