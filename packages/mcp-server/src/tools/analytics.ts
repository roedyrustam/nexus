import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type ToolRuntimeDeps, defineTool, executeGuardedTool } from '../runtime.ts';

export function registerAnalyticsTools(server: McpServer, deps: ToolRuntimeDeps): void {
  defineTool(
    server,
    'analytics_health',
    'Check website adapter health, uptime, DB status, and circuit breaker state.',
    {},
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'analytics_health',
          requiredScopes: ['analytics:read'],
          schema: { type: 'object', additionalProperties: false },
        },
        args,
        async () => ({
          ...(await deps.adapter.getHealth()),
          circuit_breaker: deps.circuitBreaker.state,
        }),
      ),
  );

  defineTool(
    server,
    'analytics_metrics',
    'Retrieve website summary metrics (pages, data records, sync jobs, users, audit events).',
    {},
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'analytics_metrics',
          requiredScopes: ['analytics:read'],
          schema: { type: 'object', additionalProperties: false },
        },
        args,
        async () => ({ metrics: await deps.adapter.getMetrics() }),
      ),
  );

  defineTool(
    server,
    'analytics_error_logs',
    'Retrieve recent error and denied audit events for agent triage.',
    {
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'analytics_error_logs',
          requiredScopes: ['analytics:read'],
          redactOutput: true,
          schema: {
            type: 'object',
            properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          errors: await deps.adapter.listErrorLogs(
            typeof args.limit === 'number' ? args.limit : 20,
          ),
        }),
      ),
  );
}
