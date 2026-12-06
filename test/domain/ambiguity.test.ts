import { describe, expect, it } from 'vitest';
import { ambiguityScope, blocksCustomer, blocksDemand } from '../../src/domain/ambiguity';
import { buildSyncPlan } from '../../src/domain/planner';
import { agentAnalysisSchema } from '../../src/domain/schemas/analysis';
import { plannerAnalysis, plannerPolicy, plannerResolution, plannerWork, source } from '../fixtures/planner';

const ambiguity = (changes: { clientKey?: string; scope?: 'customer' | 'demand' | 'note' } = {}) => ({
  code: 'SYNTHETIC_AMBIGUITY',
  description: 'Synthetic ambiguity',
  sources: [source],
  ...changes,
});

describe('ambiguity scope', () => {
  it('keeps the conservative defaults when no scope is declared', () => {
    expect(ambiguityScope(ambiguity())).toBe('customer');
    expect(ambiguityScope(ambiguity({ clientKey: 'request-a' }))).toBe('demand');
    expect(blocksCustomer(ambiguity())).toBe(true);
    expect(blocksDemand(ambiguity(), 'request-a')).toBe(true);
    expect(blocksDemand(ambiguity({ clientKey: 'request-b' }), 'request-a')).toBe(false);
  });

  it('never blocks planning for notes, even with a demand key', () => {
    const note = ambiguity({ scope: 'note', clientKey: 'request-a' });
    expect(blocksCustomer(note)).toBe(false);
    expect(blocksDemand(note, 'request-a')).toBe(false);
  });

  it('requires a demand key for demand-scoped ambiguity', () => {
    const analysis = plannerAnalysis();
    expect(agentAnalysisSchema.safeParse({ ...analysis, ambiguities: [ambiguity({ scope: 'demand' })] }).success).toBe(
      false,
    );
  });

  it('plans a demand alongside a note but sends it to review for customer-wide ambiguity', () => {
    const noted = plannerAnalysis();
    noted.ambiguities = [ambiguity({ scope: 'note' })];
    const notedPlan = buildSyncPlan(noted, plannerWork(), plannerResolution, plannerPolicy);
    expect(notedPlan.orderedCommands.some((c) => c.kind === 'create_deal')).toBe(true);
    expect(notedPlan.reviewReasons).not.toContain('DEMAND_AMBIGUOUS');

    const blocked = plannerAnalysis();
    blocked.ambiguities = [ambiguity()];
    const blockedPlan = buildSyncPlan(blocked, plannerWork(), plannerResolution, plannerPolicy);
    expect(blockedPlan.orderedCommands.some((c) => c.kind === 'create_deal')).toBe(false);
    expect(blockedPlan.reviewReasons).toContain('DEMAND_AMBIGUOUS');
  });
});
