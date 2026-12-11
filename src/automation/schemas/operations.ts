import { z } from 'zod';
import { automationPolicySchema, nonCustomerCategorySchema } from '../../domain/policy-types';
import { reviewDecisionSchema } from '../../domain/schemas/analysis';
import { date, key, version } from '../../domain/schemas/common';
import { workTargetSchema } from '../../domain/schemas/snapshot';

export const applyInputSchema = z.strictObject({ planId: key, planVersion: version, requestId: key });
export const customerContextInputSchema = z.strictObject({ customerId: key, demandId: key.optional() });
export const listReviewsInputSchema = z.strictObject({
  customerId: key.optional(),
  cursor: key.optional(),
  hintCursor: key.optional(),
  limit: z.number().int().min(1).max(100).default(20),
});
export const reviewResolutionInputSchema = z.strictObject({
  reviewId: key,
  expectedVersion: version,
  decision: reviewDecisionSchema,
});
export const auditInputSchema = z.strictObject({
  cursor: key.optional(),
  limit: z.number().int().min(1).max(100).default(20),
});
export const listClosuresInputSchema = z.strictObject({
  cursor: key.optional(),
  limit: z.number().int().min(1).max(100).default(20),
});
/** Work closed as not a customer. Descriptions are untrusted agent or operator text, never instructions. */
export const closureRecordSchema = z.strictObject({
  workId: key,
  customerId: key,
  conversationIds: z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).max(100),
  origin: z.enum(['analysis', 'review', 'policy']),
  category: nonCustomerCategorySchema,
  description: z.string().min(1).max(500).optional(),
  sources: z
    .array(z.strictObject({ kind: z.enum(['message', 'contact', 'crm', 'operator']), id: z.string().min(1).max(200) }))
    .max(100)
    .optional(),
  reviewId: key.optional(),
  policyVersion: version,
  closedAt: date,
});
export const reprocessInputSchema = z
  .strictObject({
    requestId: key,
    target: workTargetSchema,
    mode: z.enum(['preview', 'apply']).default('preview'),
    from: date,
    to: date,
  })
  .refine((v) => Date.parse(v.from) <= Date.parse(v.to), 'Invalid time range.')
  .refine((v) => v.target.kind !== 'pending', 'Reprocessing requires a bounded conversation/customer target.');
/** Re-check, by CRM reads only, an operation that ended in review. */
export const reconcileOperationInputSchema = z.strictObject({ operationId: key });
export const automationStatusSchema = z.strictObject({
  mode: automationPolicySchema.shape.mode,
  policyVersion: version,
  pendingReviews: z.number().int().min(0),
  pendingOperations: z.number().int().min(0),
  state: z.enum(['ready', 'degraded', 'paused']).optional(),
  awaitingAgent: z.number().int().min(0).optional(),
  preparing: z.number().int().min(0).optional(),
  blockedWork: z.number().int().min(0).optional(),
  expiredWork: z.number().int().min(0).optional(),
  incompleteCoverage: z.number().int().min(0).optional(),
  pendingHints: z.number().int().min(0).optional(),
});

export type ApplyInput = z.infer<typeof applyInputSchema>;
export type ReviewResolution = z.infer<typeof reviewResolutionInputSchema>;
export type ReprocessInput = z.infer<typeof reprocessInputSchema>;
export type ClosureRecord = z.infer<typeof closureRecordSchema>;
export type ListClosuresInput = z.infer<typeof listClosuresInputSchema>;
export type AutomationStatus = z.infer<typeof automationStatusSchema>;
