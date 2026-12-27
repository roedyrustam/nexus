import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { signWebhookPayload } from '@nexus-mcp/adapter-sdk';
import { validateWebhookUrl } from '@nexus-mcp/guards';
import { type ToolRuntimeDeps, defineTool, executeGuardedTool } from '../runtime.ts';

function toCsv(
  records: Array<{ id: string; external_id: string | null; payload: Record<string, unknown> }>,
): string {
  if (records.length === 0) return 'id,external_id\n';
  const keys = Array.from(new Set(records.flatMap((r) => Object.keys(r.payload)))).sort();
  const escape = (v: unknown): string => {
    const str =
      v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return `"${str.replace(/"/g, '""')}"`;
  };
  const header = ['id', 'external_id', ...keys].join(',');
  const lines = records.map((r) =>
    [escape(r.id), escape(r.external_id), ...keys.map((k) => escape(r.payload[k]))].join(','),
  );
  return [header, ...lines].join('\n');
}

export function registerDataSyncTools(server: McpServer, deps: ToolRuntimeDeps): void {
  defineTool(
    server,
    'data_inspect_schema',
    'Inspect website database tables and column definitions defensively before querying or syncing.',
    {},
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'data_inspect_schema',
          requiredScopes: ['data:read'],
          schema: { type: 'object', additionalProperties: false },
        },
        args,
        async () => ({ tables: await deps.adapter.inspectSchema() }),
      ),
  );

  defineTool(
    server,
    'data_export',
    'Export records from a named collection as JSON or CSV.',
    {
      collection: z.string().min(1).max(100),
      format: z.enum(['json', 'csv']).optional(),
      redact_pii: z.boolean().optional(),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'data_export',
          requiredScopes: ['data:read'],
          redactOutput: args.redact_pii !== false,
          schema: {
            type: 'object',
            required: ['collection'],
            properties: {
              collection: { type: 'string', minLength: 1, maxLength: 100 },
              format: { type: 'string', enum: ['json', 'csv'] },
              redact_pii: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => {
          const collection = String(args.collection);
          const format = args.format === 'csv' ? 'csv' : 'json';
          const records = await deps.adapter.exportRecords(collection);
          await deps.adapter.recordSyncJob({
            direction: 'export',
            target: collection,
            status: 'completed',
            record_count: records.length,
            summary: `Exported ${records.length} record(s) as ${format}`,
          });
          if (format === 'csv') {
            return { collection, format: 'csv', count: records.length, data: toCsv(records) };
          }
          return { collection, format: 'json', count: records.length, records };
        },
      ),
  );

  defineTool(
    server,
    'data_import',
    'Import a batch of records into a collection. Requires idempotency_key.',
    {
      collection: z.string().min(1).max(100),
      records: z
        .array(
          z.object({
            external_id: z.string().max(120).optional(),
            payload: z.record(z.unknown()),
          }),
        )
        .min(1),
      idempotency_key: z.string().min(8).max(128),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'data_import',
          requiredScopes: ['data:write'],
          mutating: true,
          idempotencyKey: args.idempotency_key,
          schema: {
            type: 'object',
            required: ['collection', 'records', 'idempotency_key'],
            properties: {
              collection: { type: 'string', minLength: 1, maxLength: 100 },
              records: { type: 'array', minItems: 1 },
              idempotency_key: { type: 'string', minLength: 8, maxLength: 128 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          sync_job: await deps.adapter.importRecords(
            String(args.collection),
            args.records as Array<{ external_id?: string; payload: Record<string, unknown> }>,
          ),
        }),
      ),
  );

  defineTool(
    server,
    'data_trigger_webhook',
    'Send an HMAC-SHA256 signed JSON webhook payload to an external endpoint. Requires idempotency_key.',
    {
      url: z.string().url(),
      event: z.string().min(1).max(100),
      payload: z.record(z.unknown()),
      idempotency_key: z.string().min(8).max(128),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'data_trigger_webhook',
          requiredScopes: ['data:write'],
          mutating: true,
          idempotencyKey: args.idempotency_key,
          schema: {
            type: 'object',
            required: ['url', 'event', 'payload', 'idempotency_key'],
            properties: {
              url: { type: 'string', minLength: 8, maxLength: 500 },
              event: { type: 'string', minLength: 1, maxLength: 100 },
              payload: { type: 'object' },
              idempotency_key: { type: 'string', minLength: 8, maxLength: 128 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => {
          const url = String(args.url);
          const event = String(args.event);
          const ssrf = validateWebhookUrl(url, {
            allowPrivate: process.env.ALLOW_PRIVATE_WEBHOOKS === 'true',
          });
          if (!ssrf.allowed) {
            throw new Error(ssrf.reason ?? 'Blocked webhook URL.');
          }
          const parsed = new URL(url);
          const body = JSON.stringify({
            event,
            timestamp: new Date().toISOString(),
            payload: args.payload,
          });
          const secret = process.env.SITE_WEBHOOK_SECRET ?? 'dev-webhook-secret';
          const signature = signWebhookPayload(body, secret);
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-nexus-event': event,
              'x-nexus-signature': signature,
            },
            body,
          });
          const job = await deps.adapter.recordSyncJob({
            direction: 'webhook',
            target: parsed.origin + parsed.pathname,
            status: res.ok ? 'completed' : 'failed',
            record_count: 1,
            summary: `Webhook ${event} -> HTTP ${res.status}`,
          });
          return { delivered: res.ok, http_status: res.status, sync_job: job };
        },
      ),
  );

  defineTool(
    server,
    'data_list_sync_jobs',
    'List recent import, export, and webhook synchronization jobs.',
    {
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'data_list_sync_jobs',
          requiredScopes: ['data:read'],
          schema: {
            type: 'object',
            properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          sync_jobs: await deps.adapter.listSyncJobs(
            typeof args.limit === 'number' ? args.limit : 20,
          ),
        }),
      ),
  );
}
