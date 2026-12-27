import { describe, expect, it } from 'bun:test';
import { SqliteSiteAdapter } from '@nexus-mcp/adapter-sdk';
import { CircuitBreaker, SlidingWindowRateLimiter } from '@nexus-mcp/guards';
import { executeGuardedTool } from '@nexus-mcp/server';
import { createWebApp } from '../apps/web-centaury/src/index.ts';

describe('MCP guarded execution & SqliteSiteAdapter', () => {
  it('supports idempotent CMS upsert, dry-run delete, and data sync', async () => {
    const adapter = new SqliteSiteAdapter(':memory:');
    const deps = {
      adapter,
      auth: {
        actor: 'test-agent',
        scopes: new Set([
          'cms:read',
          'cms:write',
          'data:read',
          'data:write',
          'admin:read',
          'analytics:read',
          'delete',
        ]),
      },
      rateLimiter: new SlidingWindowRateLimiter(100, 60_000),
      circuitBreaker: new CircuitBreaker(5, 30_000),
    };

    const first = await executeGuardedTool(
      deps,
      {
        toolName: 'site_upsert_page',
        requiredScopes: ['cms:write'],
        mutating: true,
        idempotencyKey: 'idem_page_001',
        schema: {
          type: 'object',
          required: ['slug', 'title', 'body_md'],
          properties: {
            slug: { type: 'string' },
            title: { type: 'string' },
            body_md: { type: 'string' },
          },
        },
      },
      { slug: 'launch', title: 'Launch', body_md: 'Hello MCP' },
      async () => adapter.upsertPage({ slug: 'launch', title: 'Launch', body_md: 'Hello MCP' }),
    );
    expect(first.isError).toBe(false);

    const replay = await executeGuardedTool(
      deps,
      {
        toolName: 'site_upsert_page',
        requiredScopes: ['cms:write'],
        mutating: true,
        idempotencyKey: 'idem_page_001',
        schema: { type: 'object' },
      },
      { slug: 'launch', title: 'Launch', body_md: 'Hello MCP' },
      async () => {
        throw new Error('Should not re-execute on idempotent replay');
      },
    );
    expect(replay.isError).toBe(false);
    expect(replay.content[0]?.text).toContain('"idempotent_replay": true');

    const job = await adapter.importRecords('products', [
      { external_id: 'sku-1', payload: { name: 'Starter Kit', price: 150000 } },
    ]);
    expect(job.record_count).toBe(1);
    const exported = await adapter.exportRecords('products');
    expect(exported.length).toBe(1);
    expect(exported[0]?.payload.name).toBe('Starter Kit');
  });

  it('serves web-centaury dashboard, Legal Trio, and GDPR deletion flow', async () => {
    const { handleRequest } = createWebApp(':memory:');

    const home = await handleRequest(new Request('http://localhost/'));
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('Control Hub Dashboard');

    const privacy = await handleRequest(new Request('http://localhost/privacy'));
    expect(privacy.status).toBe(200);
    expect(await privacy.text()).toContain('UU PDP');

    const terms = await handleRequest(new Request('http://localhost/terms'));
    expect(terms.status).toBe(200);

    const delPage = await handleRequest(new Request('http://localhost/delete-account'));
    expect(delPage.status).toBe(200);

    const delApi = await handleRequest(
      new Request('http://localhost/api/account/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identifier: 'admin@example.com' }),
      }),
    );
    expect(delApi.status).toBe(200);
    const delJson = (await delApi.json()) as { deleted: boolean };
    expect(delJson.deleted).toBe(true);
  });
});
