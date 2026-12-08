import { SafeError } from '../../shared/errors';

export const MESSAGE_PAGE_SIZE = 100;

interface OrderedMessage {
  id: number;
  createdAt?: number;
}

/** `undefined` when either timestamp is missing. */
const nonDecreasing = (a?: number, b?: number) => (a === undefined || b === undefined ? undefined : a <= b);

const cursorError = () => new SafeError('UPSTREAM_INVALID_RESPONSE', 'Chat message cursor did not advance.', false);

/**
 * Validate one `messages?after=` page and choose the next cursor.
 *
 * Agendor Chat filters by `id > after` but sorts by `created_at`, so messages created in the same
 * second may come with their ids swapped. Those ties are accepted and the page is returned sorted by
 * id. Any other inversion, an id at or before the cursor, or an inversion without timestamps still
 * fails closed.
 *
 * A full page ends somewhere inside its last second, and an unread message of that second may have a
 * smaller id than the ones returned. The next cursor therefore stops before the last second (callers
 * deduplicate by id). A full page made of a single second cannot advance and fails closed.
 */
export function orderMessagePage<T extends OrderedMessage>(
  messages: T[],
  after: number,
): { messages: T[]; nextAfter?: number } {
  if (messages.some((message) => message.id <= after)) throw cursorError();
  if (new Set(messages.map((message) => message.id)).size !== messages.length) throw cursorError();
  if (messages.some((m, i) => i > 0 && nonDecreasing(messages[i - 1]!.createdAt, m.createdAt) === false))
    throw cursorError();
  const sorted = [...messages].sort((a, b) => a.id - b.id);
  if (sorted.some((m, i) => m !== messages[i])) {
    // Reordering is only safe when sorting by id keeps every timestamp in order (ties within a second).
    if (messages.some((m) => m.createdAt === undefined)) throw cursorError();
    if (sorted.some((m, i) => i > 0 && !nonDecreasing(sorted[i - 1]!.createdAt, m.createdAt))) throw cursorError();
  }
  if (messages.length < MESSAGE_PAGE_SIZE) return { messages: sorted };
  const lastSecond = messages.at(-1)?.createdAt;
  if (lastSecond === undefined || messages.some((m) => m.createdAt === undefined)) {
    // Without timestamps only a strictly ascending page reaches this point; keep its last id.
    return { messages: sorted, nextAfter: sorted.at(-1)!.id };
  }
  const before = messages.filter((m) => m.createdAt! < lastSecond).map((m) => m.id);
  if (!before.length) throw cursorError();
  return { messages: sorted, nextAfter: Math.max(...before) };
}
