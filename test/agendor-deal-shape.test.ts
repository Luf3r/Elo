import { describe, expect, it } from 'vitest';
import { matchesStage } from '../src/automation/execution/reconciliation';
import { hydrateRecord } from '../src/automation/hydration';
import { plannerCatalog, plannerPolicy } from './fixtures/planner';

/** Shape of an Agendor V3 deal detail: the funnel exists only inside `dealStage`. */
const agendorDeal = {
  id: 501,
  title: 'TESTE - Synthetic analysis',
  value: 0,
  organization: { id: 11, name: 'Synthetic Organization' },
  dealStatus: { id: 1, name: 'Em andamento' },
  dealStage: { id: 102, name: 'Stage 2', sequence: 2, funnel: { id: 10, name: 'Synthetic funnel' } },
};

describe('Agendor deal read shape', () => {
  it('confirms a stage change only from the nested stage the API reads back', () => {
    expect(matchesStage(agendorDeal, { funnel: 10, dealStage: 2 })).toBe(true);
    expect(matchesStage(agendorDeal, { funnel: 10, dealStage: 3 })).toBe(false);
    expect(matchesStage(agendorDeal, { funnel: 20, dealStage: 2 })).toBe(false);
    expect(matchesStage({ id: 501, funnel: 10, dealStage: 2 }, { funnel: 10, dealStage: 2 })).toBe(false);
    expect(matchesStage(agendorDeal, {})).toBe(false);
  });

  it('hydrates the funnel and stage of a deal from the nested stage', async () => {
    const { deal } = await hydrateRecord(agendorDeal, { kind: 'deal', id: 501 }, plannerCatalog, plannerPolicy, []);
    expect(deal).toMatchObject({ funnelId: 10, stageId: 102, stage: 'preparing_proposal', status: 'open' });
  });
});
