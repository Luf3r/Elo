import { describe, expect, it } from 'vitest';
import { ATTACHMENTS_NOT_READ, RECENT_ATTACHMENT_MS, resolveAttachmentCoverage } from '../../src/domain/attachments';
import type { AgentAnalysis } from '../../src/domain/schemas/analysis';
import { plannerAnalysis, plannerWork } from '../fixtures/planner';

const now = Date.UTC(2026, 11, 6);
const recent = Math.floor(now / 1000) - 3600;
const old = Math.floor((now - RECENT_ATTACHMENT_MS) / 1000) - 3600;

function work() {
  const value = plannerWork();
  const conversation = value.snapshot.conversations[0]!;
  conversation.messages = [
    { id: 501, createdAt: recent },
    { id: 502, createdAt: old },
  ];
  conversation.attachments = [
    { id: 1, messageId: 501 },
    { id: 2, messageId: 502 },
  ];
  value.coverage = { complete: false, missingReasons: [ATTACHMENTS_NOT_READ], pagesRead: 1 };
  return value;
}

function resolve(attachments: AgentAnalysis['attachments'], served: number[] = [], covered: number[] = []) {
  const analysis = plannerAnalysis();
  analysis.attachments = attachments;
  return resolveAttachmentCoverage({
    work: work(),
    analysis,
    served: new Set(served),
    covered: new Set(covered),
    now,
  });
}

describe('attachment coverage', () => {
  it('completes coverage when the recent attachment was delivered and read, noting the old one', () => {
    const result = resolve([{ attachmentId: 1, outcome: 'read' }], [1]);
    expect(result.work.coverage).toMatchObject({ complete: true, missingReasons: [] });
    expect(result).toMatchObject({ reviewReasons: [], read: [1], historical: [2] });
  });

  it('keeps coverage incomplete when a recent attachment is not declared', () => {
    const result = resolve([]);
    expect(result.work.coverage.missingReasons).toEqual([ATTACHMENTS_NOT_READ]);
    expect(result.read).toEqual([]);
  });

  it('refuses a read claim for an attachment the server never delivered to this client', () => {
    const result = resolve([{ attachmentId: 1, outcome: 'read' }]);
    expect(result.reviewReasons).toEqual(['ATTACHMENT_READ_UNVERIFIED']);
    expect(result.read).toEqual([]);
  });

  it('sends an unreadable recent attachment to review without inventing its content', () => {
    const result = resolve([{ attachmentId: 1, outcome: 'unreadable' }]);
    expect(result.reviewReasons).toEqual(['ATTACHMENT_UNREADABLE']);
    expect(result.work.coverage.missingReasons).toEqual([]);
  });

  it('accepts attachments covered by an earlier analysis without reading them again', () => {
    const result = resolve([], [], [1, 2]);
    expect(result).toMatchObject({ reviewReasons: [], read: [], historical: [] });
    expect(result.work.coverage.complete).toBe(true);
  });

  it('treats an attachment without a dated message as recent', () => {
    const value = work();
    value.snapshot.conversations[0]!.attachments = [{ id: 3 }];
    const result = resolveAttachmentCoverage({
      work: value,
      analysis: plannerAnalysis(),
      served: new Set(),
      covered: new Set(),
      now,
    });
    expect(result.work.coverage.missingReasons).toEqual([ATTACHMENTS_NOT_READ]);
  });
});
