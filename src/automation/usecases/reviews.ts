import { parseInput } from '../../agendor/crm/schemas';
import { requireAutomationOperation } from '../../domain/authorization';
import { listClosuresInputSchema, listReviewsInputSchema, reviewResolutionInputSchema } from '../schemas';
import { automationActor, type WorkflowContext } from './context';

export async function listReviews(ctx: WorkflowContext, raw: unknown) {
  requireAutomationOperation(ctx.auth, 'reviews');
  const caller = automationActor(ctx.auth);
  return ctx.repository.listReviews(parseInput(listReviewsInputSchema, raw), caller);
}

/** Closures carry agent or operator text derived from Chat, so they need the same grants as reviews. */
export async function listClosures(ctx: WorkflowContext, raw: unknown) {
  requireAutomationOperation(ctx.auth, 'reviews');
  const caller = automationActor(ctx.auth);
  return ctx.repository.listClosures(parseInput(listClosuresInputSchema, raw), caller);
}

export async function resolveReview(ctx: WorkflowContext, raw: unknown) {
  requireAutomationOperation(ctx.auth, 'resolveReview');
  const caller = automationActor(ctx.auth);
  const input = parseInput(reviewResolutionInputSchema, raw);
  const review = await ctx.repository.resolveReview(input, caller);
  return {
    review,
    actionRequired: input.decision.kind === 'markNotCustomer' ? ('done' as const) : ('prepare' as const),
  };
}
