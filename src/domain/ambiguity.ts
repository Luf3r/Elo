import type { z } from 'zod';
import type { ambiguitySchema, ambiguityScopeSchema } from './schemas/analysis';

type Ambiguity = z.infer<typeof ambiguitySchema>;
export type AmbiguityScope = z.infer<typeof ambiguityScopeSchema>;

/** Without an explicit scope, a demand key scopes the ambiguity to that demand and its absence
 * keeps the conservative customer-wide default. */
export function ambiguityScope(ambiguity: Ambiguity): AmbiguityScope {
  return ambiguity.scope ?? (ambiguity.clientKey ? 'demand' : 'customer');
}

/** Customer-wide ambiguity blocks identity resolution and every demand attached to it. */
export function blocksCustomer(ambiguity: Ambiguity): boolean {
  return ambiguityScope(ambiguity) === 'customer';
}

/** Notes are recorded for reviewers but never block planning. */
export function blocksDemand(ambiguity: Ambiguity, clientKey: string): boolean {
  const scope = ambiguityScope(ambiguity);
  return scope === 'customer' || (scope === 'demand' && ambiguity.clientKey === clientKey);
}
