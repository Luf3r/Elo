import { describe, expect, it } from 'vitest';
import { findIgnoredContact } from '../../src/domain/ignored-contacts';
import { automationPolicySchema, updatePolicyInputSchema } from '../../src/domain/policy-types';
import { buildPolicy } from '../fixtures/builders';

describe('ignored contacts policy', () => {
  it('keeps policies stored before the list valid', () => {
    expect(automationPolicySchema.safeParse(buildPolicy()).success).toBe(true);
  });

  it('accepts ids and normalized E.164 phones with a category', () => {
    const patch = {
      ignoredContacts: [
        { chatContactId: 7, category: 'internal', label: 'Equipe comercial' },
        { phone: '+5511999990000', category: 'laboratory' },
      ],
    };
    expect(updatePolicyInputSchema.safeParse({ expectedVersion: 1, patch }).success).toBe(true);
  });

  it.each([
    [{ category: 'internal' }],
    [{ phone: '11 99999-0000', category: 'vendor' }],
    [{ phone: '+55 (11) 99999-0000', category: 'vendor' }],
    [{ chatContactId: 7, category: 'customer' }],
    [{ chatContactId: 7, category: 'internal', note: 'extra' }],
  ])('rejects an unusable entry %j', (entry) => {
    expect(automationPolicySchema.safeParse(buildPolicy({ ignoredContacts: [entry] as never })).success).toBe(false);
  });

  it('rejects duplicate ids or phones', () => {
    for (const ignoredContacts of [
      [
        { chatContactId: 7, category: 'internal' as const },
        { chatContactId: 7, category: 'vendor' as const },
      ],
      [
        { phone: '+5511999990000', category: 'internal' as const },
        { phone: '+5511999990000', category: 'laboratory' as const },
      ],
    ])
      expect(automationPolicySchema.safeParse(buildPolicy({ ignoredContacts })).success).toBe(false);
  });

  it('matches a verified contact by id or by normalized phone only', () => {
    const policy = {
      ignoredContacts: [
        { chatContactId: 7, category: 'internal' as const },
        { phone: '+5511999990000', category: 'laboratory' as const },
      ],
    };
    expect(findIgnoredContact(policy, { id: 7 })?.category).toBe('internal');
    expect(findIgnoredContact(policy, { id: 8, phoneNumber: '+55 (11) 99999-0000' })?.category).toBe('laboratory');
    expect(findIgnoredContact(policy, { id: 8, phoneNumber: '11 99999-0000' })).toBeUndefined();
    expect(findIgnoredContact(policy, null)).toBeUndefined();
    expect(findIgnoredContact({}, { id: 7 })).toBeUndefined();
  });
});
