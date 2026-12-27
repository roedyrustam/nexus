import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ALL_SCOPES, parseScopesEnv } from '@nexus-mcp/guards';
import { createAdapterFromEnv, createNexusMcpServer } from './server.ts';

async function main(): Promise<void> {
  const adapter = createAdapterFromEnv();
  const scopes = parseScopesEnv(process.env.MCP_STDIO_SCOPES, ALL_SCOPES);
  const { server } = createNexusMcpServer({
    adapter,
    auth: { actor: 'stdio-local', scopes },
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[nexus-web-mcp] stdio server ready (adapter=${adapter.name})`);
}

main().catch((err) => {
  console.error('[nexus-web-mcp] fatal error:', err);
  process.exit(1);
});
