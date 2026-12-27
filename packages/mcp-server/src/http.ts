import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { parseVirtualKeys, verifyVirtualKey } from '@nexus-mcp/guards';
import { getSinapsAiBridgeStatus } from './gateway-bridge.ts';
import { createAdapterFromEnv, createNexusMcpServer } from './server.ts';

const PORT = Number(process.env.MCP_HTTP_PORT ?? 3100);
const adapter = createAdapterFromEnv();
const virtualKeys = parseVirtualKeys(process.env.MCP_VIRTUAL_KEYS);

function extractBearer(req: Request): string | undefined {
  const auth = req.headers.get('authorization');
  if (!auth?.toLowerCase().startsWith('bearer ')) return undefined;
  return auth.slice(7).trim();
}

const httpServer = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === '/health') {
      const [health, bridge] = await Promise.all([
        adapter.getHealth(),
        getSinapsAiBridgeStatus(),
      ]);
      return Response.json({ ...health, transport: 'streamable-http', sinapsai: bridge });
    }

    if (url.pathname !== '/mcp') {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }

    // Fail-closed Bearer Virtual API Key authentication
    const matchedKey = verifyVirtualKey(extractBearer(req), virtualKeys);
    if (!matchedKey) {
      return Response.json(
        { error: 'Unauthorized: valid Virtual API Key required.' },
        { status: 401 },
      );
    }

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const { server } = createNexusMcpServer({
      adapter,
      auth: { actor: matchedKey.label, scopes: matchedKey.scopes },
    });

    await server.connect(transport);
    const response = await transport.handleRequest(req);
    if (!response.headers.get('content-type')?.includes('text/event-stream')) {
      await server.close();
    }
    return response;
  },
});

console.log(
  `[nexus-web-mcp] Streamable HTTP listening on http://localhost:${httpServer.port}/mcp (adapter=${adapter.name})`,
);
