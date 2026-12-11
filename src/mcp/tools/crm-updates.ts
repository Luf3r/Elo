import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { Env } from '../../env';
import type { AuthContext } from '../../auth';
import { crmWriteSecurity } from '../security';
import {
  updateIdInput,
  updateDealInput,
  updateDealStageInput,
  updateDealStatusInput,
  updatePersonInput,
  updateOrganizationInput,
} from '../../agendor/crm/schemas';
import { executeCoordinatedWrite, writeAnnotations } from './read';

/** Optional idempotency key: repeating a call with the same requestId returns the same operation. */
const requestId = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .optional()
  .describe('Idempotency key. Repeating it with the same patch returns the same operation instead of writing again.');
const withRequest = updateIdInput.extend({ requestId });
const dealPatchInput = withRequest.extend({ patch: updateDealInput });
const dealStageInput = withRequest.extend({ patch: updateDealStageInput });
const dealStatusInput = withRequest.extend({ patch: updateDealStatusInput });
const personPatchInput = withRequest.extend({ patch: updatePersonInput });
const organizationPatchInput = withRequest.extend({ patch: updateOrganizationInput });

export function registerCrmUpdates(server: McpServer, env: Env, auth: AuthContext, signal?: AbortSignal): void {
  server.registerTool(
    'crm_update_deal',
    {
      description:
        'Update an existing deal title, value, description or ranking. Provide its exact ID and a non-empty patch. Cannot change owner, status, relationships or custom fields.',
      inputSchema: dealPatchInput,
      annotations: writeAnnotations,
      _meta: crmWriteSecurity,
    },
    async ({ id, patch, requestId }, ctx) =>
      executeCoordinatedWrite(env, auth, 'crm_update_deal', id, patch, ctx.mcpReq.signal, signal, requestId),
  );

  server.registerTool(
    'crm_update_deal_stage',
    {
      description:
        'Move an existing deal to a stage. dealStage is the stage sequence in its funnel (1 = first stage), NOT the stage ID; get sequences with crm_get_configuration section stages. Include funnel when the target stage belongs to a non-default funnel. Agendor checks the required fields of the target stage. Cannot change won/lost status (use crm_update_deal_status). Returns operationId/requestId; if it does not end applied, follow pendingReasons and recovery instead of repeating it.',
      inputSchema: dealStageInput,
      annotations: writeAnnotations,
      _meta: crmWriteSecurity,
    },
    async ({ id, patch, requestId }, ctx) =>
      executeCoordinatedWrite(env, auth, 'crm_update_deal_stage', id, patch, ctx.mcpReq.signal, signal, requestId),
  );

  server.registerTool(
    'crm_update_deal_status',
    {
      description:
        'Mark an existing deal as won, lost or ongoing (reopen). lossReason (ID from crm_get_configuration section lossReasons, optional description) only with lost; endDate (YYYY-MM-DD closing date) only with won/lost. Owner, stage, value and other fields are not sent. Agendor checks required fields and stamps wonAt/lostAt; the result is confirmed by read-back. Pass a requestId for idempotency; if it does not end applied, follow pendingReasons and recovery instead of repeating it.',
      inputSchema: dealStatusInput,
      annotations: writeAnnotations,
      _meta: crmWriteSecurity,
    },
    async ({ id, patch, requestId }, ctx) =>
      executeCoordinatedWrite(env, auth, 'crm_update_deal_status', id, patch, ctx.mcpReq.signal, signal, requestId),
  );

  server.registerTool(
    'crm_update_person',
    {
      description:
        'Update allowlisted fields of an existing person: name, role, description, birthday, ranking, and email/work/mobile contact values. Provide an exact ID and non-empty patch.',
      inputSchema: personPatchInput,
      annotations: writeAnnotations,
      _meta: crmWriteSecurity,
    },
    async ({ id, patch, requestId }, ctx) =>
      executeCoordinatedWrite(env, auth, 'crm_update_person', id, patch, ctx.mcpReq.signal, signal, requestId),
  );

  server.registerTool(
    'crm_update_organization',
    {
      description:
        'Update allowlisted fields of an existing organization: name, legal name, description, website, ranking, and email/work/mobile contact values. Provide an exact ID and non-empty patch.',
      inputSchema: organizationPatchInput,
      annotations: writeAnnotations,
      _meta: crmWriteSecurity,
    },
    async ({ id, patch, requestId }, ctx) =>
      executeCoordinatedWrite(env, auth, 'crm_update_organization', id, patch, ctx.mcpReq.signal, signal, requestId),
  );
}
