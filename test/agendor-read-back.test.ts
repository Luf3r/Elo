import { describe, expect, it } from 'vitest';
import { matchesFields, matchesStage } from '../src/automation/execution/reconciliation';
import { safeError } from '../src/shared/errors';

// Read shapes below mirror Agendor V3 detail responses (GET /deals/:id, /tasks/:id, /organizations/:id),
// with synthetic values. Writes use the request DTO names, so each case proves the mapping between them.
const deal = {
  id: 501,
  title: '1540.2026 - Synthetic analysis',
  value: 4900,
  startTime: '2026-10-22T04:00:00.000Z',
  organization: { id: 11, name: 'Synthetic Organization' },
  owner: { accountId: 1, id: 984, name: 'Synthetic Owner' },
  dealStage: { id: 102, name: 'Stage 2', sequence: 2, funnel: { id: 10, name: 'Synthetic funnel' } },
  customFields: { proposal_number: '1540', priority: 2 },
};
const task = {
  id: 9,
  text: 'Synthetic follow-up',
  type: 'WhatsApp',
  dueDate: '2026-11-21T12:06:00.000Z',
  assignedUsers: [
    { accountId: 1, id: 7, name: 'B' },
    { accountId: 1, id: 3, name: 'A' },
  ],
};
const organization = {
  id: 11,
  name: 'Synthetic Organization',
  cnpj: '00.000.000/0001-91',
  ownerUser: { accountId: 1, id: 984, name: 'Synthetic Owner' },
  category: { id: 5, name: 'Synthetic category' },
  address: {
    country: 'Brasil',
    state: 'MS',
    city: 'Campo Grande',
    district: 'Centro',
    streetName: 'Rua Sintética',
    streetNumber: 100,
    additionalInfo: 'Sala 1',
    postalCode: '79000-000',
  },
};

describe('Agendor read-back confirmation', () => {
  it('confirms a created deal from the fields Agendor reads back', () => {
    expect(
      matchesFields(deal, {
        title: '1540.2026 - Synthetic analysis',
        value: 4900,
        startTime: '2026-10-22T00:00:00-04:00',
        ownerUser: 984,
        checkRequiredFields: true,
      }),
    ).toBe(true);
    expect(matchesFields(deal, { ownerUser: 985 })).toBe(false);
    expect(matchesFields(deal, { startTime: '2026-10-22T00:00:00.000Z' })).toBe(false);
    expect(matchesFields(deal, { value: 4901 })).toBe(false);
  });

  it('confirms custom fields by catalog key and fails closed otherwise', () => {
    expect(matchesFields(deal, { customFields: [{ id: 'proposal_number', value: '1540' }] })).toBe(true);
    expect(matchesFields(deal, { customFields: [{ id: 'proposal_number', value: '1541' }] })).toBe(false);
    expect(matchesFields(deal, { customFields: [{ id: 'missing', value: null }] })).toBe(false);
    expect(matchesFields(deal, { customFields: [{ id: 77, value: 2 }] })).toBe(false);
    expect(matchesFields({ ...deal, customFields: undefined }, { customFields: [{ id: 'priority', value: 2 }] })).toBe(
      false,
    );
  });

  it('confirms a task from its read labels, due date and assignee objects', () => {
    expect(
      matchesFields(task, {
        text: 'Synthetic follow-up',
        type: 'WHATSAPP',
        due_date: '2026-11-21T08:06:00-04:00',
        assigned_users: [3, 7],
      }),
    ).toBe(true);
    expect(matchesFields({ ...task, type: 'Reunião' }, { type: 'REUNIAO' })).toBe(true);
    expect(matchesFields({ ...task, type: 'Ligação' }, { type: 'LIGACAO' })).toBe(true);
    expect(matchesFields(task, { type: 'EMAIL' })).toBe(false);
    expect(matchesFields({ ...task, type: null }, { type: 'WHATSAPP' })).toBe(false);
    expect(matchesFields(task, { assigned_users: [3] })).toBe(false);
    expect(matchesFields(task, { due_date: '2026-11-22T12:06:00.000Z' })).toBe(false);
  });

  it('confirms an organization address by its camelCase read keys but never a city ID', () => {
    expect(
      matchesFields(organization, {
        name: 'Synthetic Organization',
        category: 5,
        address: { street_name: 'Rua Sintética', street_number: 100, postal_code: '79000-000', district: 'Centro' },
      }),
    ).toBe(true);
    // Agendor reads the city back as a name, so a written city ID cannot be proven.
    expect(matchesFields(organization, { address: { city: 4321 } })).toBe(false);
    expect(matchesFields(organization, { address: { street_number: 101 } })).toBe(false);
  });

  it('confirms a legacy stage move by sequence, with or without a funnel', () => {
    expect(matchesStage(deal, { dealStage: 2 })).toBe(true);
    expect(matchesStage(deal, { dealStage: 2, funnel: 10 })).toBe(true);
    expect(matchesStage(deal, { dealStage: 102 })).toBe(false);
    expect(matchesStage(deal, { dealStage: 2, funnel: 20 })).toBe(false);
  });
});

describe('state guard errors', () => {
  it('reports Durable Object decisions with their meaning instead of a retryable outage', () => {
    expect(safeError(new Error('WORK_BUSY'))).toMatchObject({ code: 'CONFLICT', retryable: true, status: 409 });
    expect(safeError(new Error('IDEMPOTENCY_CONFLICT'))).toMatchObject({
      code: 'CONFLICT',
      retryable: false,
      status: 409,
    });
    expect(safeError(new Error('AUTHORIZATION_EXPIRED'))).toMatchObject({
      code: 'WORK_STALE',
      retryable: false,
      status: 409,
    });
    expect(safeError(new Error('something else'))).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', status: 503 });
    expect(safeError(new Error('constructor'))).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
  });
});
