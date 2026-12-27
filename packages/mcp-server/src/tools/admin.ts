import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { UserRole } from '@nexus-mcp/adapter-sdk';
import { type ToolRuntimeDeps, defineTool, executeGuardedTool } from '../runtime.ts';

export function registerAdminTools(server: McpServer, deps: ToolRuntimeDeps): void {
  defineTool(
    server,
    'admin_list_users',
    'List registered website users with automatic PII redaction.',
    {},
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'admin_list_users',
          requiredScopes: ['admin:read'],
          redactOutput: true,
          schema: { type: 'object', additionalProperties: false },
        },
        args,
        async () => ({ users: await deps.adapter.listUsers() }),
      ),
  );

  defineTool(
    server,
    'admin_update_role',
    'Update a user role (viewer, editor, admin). Requires idempotency_key.',
    {
      user_id: z.string().min(1).max(100),
      role: z.enum(['viewer', 'editor', 'admin']),
      idempotency_key: z.string().min(8).max(128),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'admin_update_role',
          requiredScopes: ['admin:write'],
          mutating: true,
          redactOutput: true,
          idempotencyKey: args.idempotency_key,
          schema: {
            type: 'object',
            required: ['user_id', 'role', 'idempotency_key'],
            properties: {
              user_id: { type: 'string', minLength: 1, maxLength: 100 },
              role: { type: 'string', enum: ['viewer', 'editor', 'admin'] },
              idempotency_key: { type: 'string', minLength: 8, maxLength: 128 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => {
          const userId = String(args.user_id);
          const user = await deps.adapter.updateUserRole(userId, args.role as UserRole);
          if (!user) throw new Error(`User not found: ${userId}`);
          return { user };
        },
      ),
  );

  defineTool(
    server,
    'admin_get_settings',
    'Read website configuration and feature flags.',
    {},
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'admin_get_settings',
          requiredScopes: ['admin:read'],
          redactOutput: true,
          schema: { type: 'object', additionalProperties: false },
        },
        args,
        async () => ({ settings: await deps.adapter.getSettings() }),
      ),
  );

  defineTool(
    server,
    'admin_update_settings',
    'Patch website configuration keys and feature flags. Requires idempotency_key.',
    {
      patch: z.record(z.unknown()),
      idempotency_key: z.string().min(8).max(128),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'admin_update_settings',
          requiredScopes: ['admin:write'],
          mutating: true,
          redactOutput: true,
          idempotencyKey: args.idempotency_key,
          schema: {
            type: 'object',
            required: ['patch', 'idempotency_key'],
            properties: {
              patch: { type: 'object' },
              idempotency_key: { type: 'string', minLength: 8, maxLength: 128 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          settings: await deps.adapter.updateSettings(args.patch as Record<string, unknown>),
        }),
      ),
  );

  defineTool(
    server,
    'admin_get_audit_log',
    'Retrieve recent MCP action audit logs.',
    {
      limit: z.number().int().min(1).max(200).optional(),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'admin_get_audit_log',
          requiredScopes: ['admin:read'],
          redactOutput: true,
          schema: {
            type: 'object',
            properties: { limit: { type: 'integer', minimum: 1, maximum: 200 } },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          audit_logs: await deps.adapter.listAuditLogs(
            typeof args.limit === 'number' ? args.limit : 30,
          ),
        }),
      ),
  );
}
