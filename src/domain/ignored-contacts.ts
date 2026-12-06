import { normalizedPhone } from './identity-candidates';
import type { AutomationPolicy, IgnoredContact } from './policy-types';

/** Match only server-verified contact data against the policy list. An unreadable
 * contact never matches, so the conversation follows the normal reviewed flow. */
export function findIgnoredContact(
  policy: Pick<AutomationPolicy, 'ignoredContacts'>,
  contact: { id?: number; phoneNumber?: string } | null | undefined,
): IgnoredContact | undefined {
  if (!contact) return undefined;
  const phone = contact.phoneNumber === undefined ? undefined : normalizedPhone(contact.phoneNumber);
  return (policy.ignoredContacts ?? []).find(
    (entry) =>
      (entry.chatContactId !== undefined && entry.chatContactId === contact.id) ||
      (entry.phone !== undefined && phone !== undefined && entry.phone === phone),
  );
}
