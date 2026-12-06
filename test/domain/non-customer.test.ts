import { describe, expect, it } from 'vitest';
import { findIgnoredContact } from '../../src/domain/ignored-contacts';
import { resolveCustomer } from '../../src/domain/identity';
import { buildNonCustomerPlan } from '../../src/domain/planner';
import { applyReviewDecision } from '../../src/domain/reviews';
import { automationPolicySchema, updatePolicyInputSchema } from '../../src/domain/policy-types';
import { agentAnalysisSchema, reviewDecisionSchema, type AgentAnalysis } from '../../src/domain/schemas/analysis';
import { buildCandidates, buildPolicy } from '../fixtures/builders';
import { plannerPolicy, plannerWork, source } from '../fixtures/planner';

const notCustomer = (overrides: Partial<AgentAnalysis> = {}): AgentAnalysis => ({
  customerSelection: {
    kind: 'notCustomer',
    category: 'laboratory',
    description: 'Partner laboratory sending internal sample results.',
    sources: [source],
  },
  facts: [],
  demands: [],
  ambiguities: [],
  ...overrides,
});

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

describe('not-customer analysis', () => {
  it('requires a category, evidence and no demands or facts', () => {
    expect(agentAnalysisSchema.safeParse(notCustomer()).success).toBe(true);
    const base = notCustomer();
    const withoutSources = { ...base, customerSelection: { ...base.customerSelection, sources: [] } };
    expect(agentAnalysisSchema.safeParse(withoutSources).success).toBe(false);
    const withFact = notCustomer({
      facts: [{ entity: 'organization', field: 'name', value: 'Lab', certainty: 'confirmed', sources: [source] }],
    });
    expect(agentAnalysisSchema.safeParse(withFact).success).toBe(false);
  });

  it('closes complete work without commands and keeps the claim on the plan', () => {
    const plan = buildNonCustomerPlan(notCustomer(), plannerWork(), plannerPolicy);
    expect(plan).toMatchObject({
      state: 'noop',
      orderedCommands: [],
      reviewReasons: [],
      closure: { kind: 'not_customer', category: 'laboratory', sourceRefs: [source] },
    });
  });

  it.each([
    [
      'a verified native CRM link',
      () => {
        const work = plannerWork();
        work.snapshot.candidates.crmContactLink = { status: 'verified', chatContactId: 2, crmPersonId: 5 };
        return work;
      },
      'NOT_CUSTOMER_CONFLICTS_WITH_CRM',
    ],
    ['published customer context', () => ({ ...plannerWork(), contextVersion: 1 }), 'NOT_CUSTOMER_CONFLICTS_WITH_CRM'],
    [
      'incomplete coverage',
      () => ({ ...plannerWork(), coverage: { complete: false, missingReasons: ['history_partial'], pagesRead: 1 } }),
      'SNAPSHOT_COVERAGE_INCOMPLETE',
    ],
  ])('keeps the work in review with %s', (_label, work, reason) => {
    const plan = buildNonCustomerPlan(notCustomer(), work(), plannerPolicy);
    expect(plan.state).toBe('review');
    expect(plan.orderedCommands).toEqual([]);
    expect(plan.reviewReasons).toContain(reason);
  });

  it('keeps the work in review on blocking ambiguity, unknown evidence or disabled policy', () => {
    const ambiguity = { code: 'MAYBE_CUSTOMER', description: 'Asked for a quote.', sources: [source] };
    expect(
      buildNonCustomerPlan(notCustomer({ ambiguities: [ambiguity] }), plannerWork(), plannerPolicy).reviewReasons,
    ).toContain('NOT_CUSTOMER_AMBIGUOUS');
    expect(
      buildNonCustomerPlan(
        notCustomer({ ambiguities: [{ ...ambiguity, scope: 'note' }] }),
        plannerWork(),
        plannerPolicy,
      ).state,
    ).toBe('noop');
    const stale = notCustomer();
    if (stale.customerSelection.kind === 'notCustomer')
      stale.customerSelection.sources = [{ ...source, revision: 'stale' }];
    expect(buildNonCustomerPlan(stale, plannerWork(), plannerPolicy).reviewReasons).toContain(
      'ANALYSIS_EVIDENCE_INVALID',
    );
    expect(
      buildNonCustomerPlan(notCustomer(), plannerWork(), { ...plannerPolicy, mode: 'disabled' }).reviewReasons,
    ).toContain('AUTOMATION_DISABLED');
  });

  it('never resolves a CRM identity from a non-customer selection', () => {
    const resolution = resolveCustomer(notCustomer(), buildCandidates([]), plannerWork().snapshot.catalog);
    expect(resolution).toMatchObject({ kind: 'review', reviewReasons: ['NOT_CUSTOMER_SELECTION'] });
  });
});

describe('not-customer review decision', () => {
  it('requires a category and a bounded reason', () => {
    const decision = { kind: 'markNotCustomer', category: 'vendor', reason: 'Fornecedor.' };
    expect(reviewDecisionSchema.safeParse(decision).success).toBe(true);
    expect(reviewDecisionSchema.safeParse({ ...decision, reason: '' }).success).toBe(false);
    expect(reviewDecisionSchema.safeParse({ ...decision, reason: 'x'.repeat(501) }).success).toBe(false);
    expect(reviewDecisionSchema.safeParse({ ...decision, category: 'customer' }).success).toBe(false);
  });

  it('is terminal and never replays into a new analysis', () => {
    const analysis = notCustomer();
    expect(() =>
      applyReviewDecision(analysis, {
        reviewId: 'review-1',
        version: 2,
        sourceSnapshotVersion: 1,
        sourceRefs: [],
        analysis,
        policyVersion: 1,
        decision: { kind: 'markNotCustomer', category: 'internal', reason: 'Equipe interna.' },
      }),
    ).toThrow('REVIEW_DECISION_TERMINAL');
  });
});
