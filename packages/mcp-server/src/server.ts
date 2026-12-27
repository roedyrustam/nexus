import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  type AuthContext,
  CircuitBreaker,
  SlidingWindowRateLimiter,
} from '@nexus-mcp/guards';
import {
  HttpSiteAdapter,
  PostgresSiteAdapter,
  type SiteAdapter,
  SqliteSiteAdapter,
  WordPressSiteAdapter,
} from '@nexus-mcp/adapter-sdk';
import { registerCmsTools } from './tools/cms.ts';
import { registerDataSyncTools } from './tools/data-sync.ts';
import { registerAdminTools } from './tools/admin.ts';
import { registerAnalyticsTools } from './tools/analytics.ts';
import { registerRagTools } from './tools/rag.ts';
import type { ToolRuntimeDeps } from './runtime.ts';

export function createAdapterFromEnv(): SiteAdapter {
  const mode = process.env.SITE_ADAPTER_MODE ?? 'sqlite';
  if (mode === 'postgres') {
    return new PostgresSiteAdapter(process.env.DATABASE_URL ?? '');
  }
  if (mode === 'wordpress') {
    return new WordPressSiteAdapter({
      baseUrl: process.env.WP_SITE_URL ?? 'https://kausa.co.id',
      username: process.env.WP_APP_USER,
      applicationPassword: process.env.WP_APP_PASSWORD,
    });
  }
  if (mode === 'http') {
    const baseUrl = process.env.SITE_API_URL ?? 'http://localhost:3000';
    return new HttpSiteAdapter({
      baseUrl,
      apiKey: process.env.SITE_API_KEY,
      hmacSecret: process.env.SITE_WEBHOOK_SECRET,
    });
  }
  return new SqliteSiteAdapter(process.env.NEXUS_DB_PATH ?? './data/nexus.sqlite');
}

export function createNexusMcpServer(options: {
  adapter: SiteAdapter;
  auth: AuthContext;
  rateLimitPerMin?: number;
}): { server: McpServer; deps: ToolRuntimeDeps } {
  const server = new McpServer({
    name: 'nexus-web-mcp',
    version: '1.0.0',
  });

  const deps: ToolRuntimeDeps = {
    adapter: options.adapter,
    auth: options.auth,
    rateLimiter: new SlidingWindowRateLimiter(options.rateLimitPerMin ?? 120, 60_000),
    circuitBreaker: new CircuitBreaker(5, 30_000),
  };

  registerCmsTools(server, deps);
  registerDataSyncTools(server, deps);
  registerAdminTools(server, deps);
  registerAnalyticsTools(server, deps);
  registerRagTools(server, deps);

  // Live resource exposing schema snapshot for defensive agent discovery
  server.resource('site-schema', 'nexus://site/schema', async (uri) => {
    const schema = await deps.adapter.inspectSchema();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(schema, null, 2),
        },
      ],
    };
  });

  server.resource('site-health', 'nexus://site/health', async (uri) => {
    const health = await deps.adapter.getHealth();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(health, null, 2),
        },
      ],
    };
  });

  // Reusable operational prompt template
  server.prompt(
    'site-daily-ops',
    'Inspect website health, metrics, recent sync jobs, and error logs.',
    async () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Jalankan pemeriksaan harian website: panggil analytics_health, analytics_metrics, data_list_sync_jobs, dan analytics_error_logs lalu rangkum tindakan prioritas.',
          },
        },
      ],
    }),
  );

  return { server, deps };
}
