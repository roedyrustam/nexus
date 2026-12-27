import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { isDryRun } from '@nexus-mcp/guards';
import type { PageStatus } from '@nexus-mcp/adapter-sdk';
import { type ToolRuntimeDeps, defineTool, executeGuardedTool } from '../runtime.ts';

export function registerCmsTools(server: McpServer, deps: ToolRuntimeDeps): void {
  defineTool(
    server,
    'site_list_pages',
    'List website CMS pages with optional status filter and search query.',
    {
      status: z.enum(['draft', 'published', 'archived']).optional(),
      query: z.string().max(120).optional(),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'site_list_pages',
          requiredScopes: ['cms:read'],
          schema: {
            type: 'object',
            properties: {
              status: { type: 'string', enum: ['draft', 'published', 'archived'] },
              query: { type: 'string', maxLength: 120 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          pages: await deps.adapter.listPages({
            status: args.status as PageStatus | undefined,
            query: args.query as string | undefined,
          }),
        }),
      ),
  );

  defineTool(
    server,
    'site_get_page',
    'Retrieve a single website page by slug or id.',
    {
      slug_or_id: z.string().min(1).max(160),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'site_get_page',
          requiredScopes: ['cms:read'],
          schema: {
            type: 'object',
            required: ['slug_or_id'],
            properties: { slug_or_id: { type: 'string', minLength: 1, maxLength: 160 } },
            additionalProperties: false,
          },
        },
        args,
        async () => {
          const slugOrId = String(args.slug_or_id);
          const page = await deps.adapter.getPage(slugOrId);
          if (!page) throw new Error(`Page not found: ${slugOrId}`);
          return { page };
        },
      ),
  );

  defineTool(
    server,
    'site_upsert_page',
    'Create or update a CMS page and its SEO metadata. Requires idempotency_key.',
    {
      slug: z.string().min(1).max(120),
      title: z.string().min(1).max(200),
      body_md: z.string().max(50_000),
      status: z.enum(['draft', 'published', 'archived']).optional(),
      seo_title: z.string().max(120).optional(),
      seo_description: z.string().max(300).optional(),
      idempotency_key: z.string().min(8).max(128),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'site_upsert_page',
          requiredScopes: ['cms:write'],
          mutating: true,
          idempotencyKey: args.idempotency_key,
          schema: {
            type: 'object',
            required: ['slug', 'title', 'body_md', 'idempotency_key'],
            properties: {
              slug: { type: 'string', minLength: 1, maxLength: 120 },
              title: { type: 'string', minLength: 1, maxLength: 200 },
              body_md: { type: 'string', maxLength: 50_000 },
              status: { type: 'string', enum: ['draft', 'published', 'archived'] },
              seo_title: { type: 'string', maxLength: 120 },
              seo_description: { type: 'string', maxLength: 300 },
              idempotency_key: { type: 'string', minLength: 8, maxLength: 128 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          page: await deps.adapter.upsertPage({
            slug: String(args.slug),
            title: String(args.title),
            body_md: String(args.body_md),
            status: args.status as PageStatus | undefined,
            seo_title: args.seo_title as string | undefined,
            seo_description: args.seo_description as string | undefined,
          }),
        }),
      ),
  );

  defineTool(
    server,
    'site_delete_page',
    'Delete a CMS page. Defaults to dry_run=true for safety; requires delete scope and idempotency_key.',
    {
      slug_or_id: z.string().min(1).max(160),
      dry_run: z.boolean().optional(),
      idempotency_key: z.string().min(8).max(128),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'site_delete_page',
          requiredScopes: ['cms:write', 'delete'],
          mutating: true,
          idempotencyKey: args.idempotency_key,
          schema: {
            type: 'object',
            required: ['slug_or_id', 'idempotency_key'],
            properties: {
              slug_or_id: { type: 'string', minLength: 1, maxLength: 160 },
              dry_run: { type: 'boolean' },
              idempotency_key: { type: 'string', minLength: 8, maxLength: 128 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => {
          const slugOrId = String(args.slug_or_id);
          const dryRun = isDryRun(args.dry_run, true);
          const target = await deps.adapter.getPage(slugOrId);
          if (dryRun) {
            return {
              dry_run: true,
              would_delete: target ? { id: target.id, slug: target.slug, title: target.title } : null,
              message: target
                ? 'Set dry_run=false with a new idempotency_key to permanently delete this page.'
                : 'No matching page found.',
            };
          }
          return deps.adapter.deletePage(slugOrId);
        },
      ),
  );

  defineTool(
    server,
    'site_upsert_menu',
    'Create or update a navigation menu. Requires idempotency_key.',
    {
      key: z.string().min(1).max(80),
      items: z.array(
        z.object({
          label: z.string().min(1).max(80),
          href: z.string().min(1).max(240),
        }),
      ),
      idempotency_key: z.string().min(8).max(128),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'site_upsert_menu',
          requiredScopes: ['cms:write'],
          mutating: true,
          idempotencyKey: args.idempotency_key,
          schema: {
            type: 'object',
            required: ['key', 'items', 'idempotency_key'],
            properties: {
              key: { type: 'string', minLength: 1, maxLength: 80 },
              items: {
                type: 'array',
                minItems: 1,
                items: {
                  type: 'object',
                  required: ['label', 'href'],
                  properties: {
                    label: { type: 'string', minLength: 1, maxLength: 80 },
                    href: { type: 'string', minLength: 1, maxLength: 240 },
                  },
                },
              },
              idempotency_key: { type: 'string', minLength: 8, maxLength: 128 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          menu: await deps.adapter.upsertMenu(
            String(args.key),
            args.items as Array<{ label: string; href: string }>,
          ),
        }),
      ),
  );
}
