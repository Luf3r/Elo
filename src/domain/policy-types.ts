import { z } from 'zod';
import { TENANT_ACCOUNT_KEY } from '../app/config/tenant';
import { crmIdSchema } from '../shared/contracts/crm-mutations';
export const capabilitySchema = z.enum([
  'crm:read',
  'chat:read',
  'crm:create',
  'crm:enrich',
  'crm:write',
  'automation:read',
  'automation:process',
  'automation:manage',
]);
/** Who started the demand; `renewal` is a tenant-initiated contract renewal with its own funnel. */
export const approachKeySchema = z.enum(['client', TENANT_ACCOUNT_KEY, 'renewal'] as const);
export const stageKeySchema = z.enum(['new_request', 'preparing_proposal', 'internal_approval', 'proposal_sent']);
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** Why a counterparty is not a customer; shared by the policy list and the analysis outcome. */
export const nonCustomerCategorySchema = z.enum(['internal', 'laboratory', 'vendor', 'other']);
/** Normalized E.164 with an explicit country prefix, the form identity matching compares. */
const ignoredPhoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/);
export const ignoredContactSchema = z
  .strictObject({
    chatContactId: crmIdSchema.optional(),
    phone: ignoredPhoneSchema.optional(),
    category: nonCustomerCategorySchema,
    label: z.string().min(1).max(80).optional(),
  })
  .refine((v) => v.chatContactId !== undefined || v.phone !== undefined, 'Provide chatContactId or phone.');
export const ignoredContactsSchema = z
  .array(ignoredContactSchema)
  .max(200)
  .refine((list) => {
    const ids = list.flatMap((c) => (c.chatContactId === undefined ? [] : [c.chatContactId]));
    const phones = list.flatMap((c) => (c.phone === undefined ? [] : [c.phone]));
    return new Set(ids).size === ids.length && new Set(phones).size === phones.length;
  }, 'Duplicate ignored contact.');
export const automationPolicySchema = z.strictObject({
  version,
  mode: z.enum(['disabled', 'preview', 'apply']),
  allowedInboxIds: z.array(crmIdSchema).max(100),
  capabilities: z.array(capabilitySchema).max(8),
  funnelMapping: z.strictObject({
    client: crmIdSchema.optional(),
    [TENANT_ACCOUNT_KEY]: crmIdSchema.optional(),
    renewal: crmIdSchema.optional(),
  }),
  stageMapping: z
    .array(z.strictObject({ funnelId: crmIdSchema, stage: stageKeySchema, stageId: crmIdSchema }))
    .max(100),
  customFieldMapping: z
    .array(
      z.strictObject({
        entity: z.enum(['organizations', 'people', 'deals']),
        field: z
          .string()
          .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,99}$/)
          .refine((v) => !['constructor', 'prototype', '__proto__'].includes(v)),
        catalogFieldId: z.union([
          crmIdSchema,
          z
            .string()
            .regex(/^[a-zA-Z0-9_-]{1,100}$/)
            .refine((v) => !['constructor', 'prototype', '__proto__'].includes(v)),
        ]),
      }),
    )
    .max(100),
  nativeCreatorDisabled: z.boolean(),
  /** Known non-customers skipped before any message or CRM read; absent means none. */
  ignoredContacts: ignoredContactsSchema.optional(),
  limits: z.strictObject({
    maxConversations: z.number().int().min(1).max(100),
    maxCommands: z.number().int().min(1).max(100),
    maxRequests: z.number().int().min(1).max(100),
  }),
});
export const policyPatchSchema = automationPolicySchema
  .omit({ version: true })
  .partial()
  .refine((v) => Object.keys(v).length > 0);
export const updatePolicyInputSchema = z.strictObject({ expectedVersion: version, patch: policyPatchSchema });
export type AutomationPolicy = z.infer<typeof automationPolicySchema>;
export type PolicyPatch = z.infer<typeof policyPatchSchema>;
export type Capability = z.infer<typeof capabilitySchema>;
export type NonCustomerCategory = z.infer<typeof nonCustomerCategorySchema>;
export type IgnoredContact = z.infer<typeof ignoredContactSchema>;
