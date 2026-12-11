import { z } from 'zod';
import type { McpServer, StandardSchemaWithJSON } from '@modelcontextprotocol/server';
import type { Env } from '../../env';
import type { AuthContext } from '../../auth';
import {
  createOrganizationSchema,
  createPersonSchema,
  createDealSchema,
  createTaskSchema,
} from '../../agendor/crm/mutation-schemas';
import { executeDirectCommand } from '../../automation/direct';
import { retryDirectOperation, retryOperationInputSchema } from '../../automation/direct-retry';
import { crmCreateSecurity, crmDirectRetrySecurity } from '../security';
import { writeAnnotations } from './read';
import { jsonToolResult, errorToolResult } from '../result';
const requestId = z.string().trim().min(1).max(200);
export function registerCrmCreate(server: McpServer, env: Env, auth: AuthContext, requestSignal?: AbortSignal) {
  const configs: readonly [import('../../automation/direct').DirectToolName, StandardSchemaWithJSON, string][] = [
    [
      'crm_create_organization',
      z.strictObject({ requestId, record: createOrganizationSchema }),
      'Create an organization',
    ],
    ['crm_create_person', z.strictObject({ requestId, record: createPersonSchema }), 'Create a person'],
    ['crm_create_deal', createDealSchema.extend({ requestId }), 'Create a deal under one explicit organization/person'],
    [
      'crm_create_task',
      createTaskSchema.extend({ requestId }),
      'Create a task under one explicit organization/person/deal',
    ],
  ] as const;
  for (const [name, inputSchema, description] of configs)
    server.registerTool(
      name,
      {
        description: `${description} through a reserved typed command and read-back verification. requestId is required and cannot be reused with another payload. Returns operation receipts; uncertain writes require reconciliation. No arbitrary routes or account selection.`,
        inputSchema,
        annotations: writeAnnotations,
        _meta: crmCreateSecurity,
      },
      async (input, ctx) => {
        try {
          return jsonToolResult(
            await executeDirectCommand(
              env,
              auth,
              name,
              input,
              requestSignal ? AbortSignal.any([requestSignal, ctx.mcpReq.signal]) : ctx.mcpReq.signal,
            ),
          );
        } catch (error) {
          return errorToolResult(error);
        }
      },
    );
  server.registerTool(
    'crm_retry_operation',
    {
      description:
        'Retry a direct CRM write (crm_create_*, crm_enrich_*, crm_update_*) of this OAuth actor whose operation stopped in review or with expired authorization, keeping its operationId, command and requestId. The write is sent again only when no earlier attempt can have taken effect: every attempt was rejected before sending; for a creation whose sends were never answered, a complete CRM listing finds no record with the same title/text under the parent (deals, tasks) or the same name, CNPJ or e-mail created since the operation (organizations, people); for an update, the record lacks the fields and was not updated since. A write the CRM answered, or an update already visible, is reconciled by reads, never resent. Otherwise nothing is sent and pendingReasons say why (possibleEffects lists records to check). Requires the scope that created the operation.',
      inputSchema: retryOperationInputSchema,
      annotations: writeAnnotations,
      _meta: crmDirectRetrySecurity,
    },
    async (input, ctx) => {
      try {
        return jsonToolResult(
          await retryDirectOperation(
            env,
            auth,
            input,
            requestSignal ? AbortSignal.any([requestSignal, ctx.mcpReq.signal]) : ctx.mcpReq.signal,
          ),
        );
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );
}
