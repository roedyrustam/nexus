#!/usr/bin/env bun
/**
 * nexus-mcp CLI utility:
 *   bun run cli keygen [label] [scopes]   -> generate random Virtual API Key + SHA-256 hash entry
 *   bun run cli doctor                    -> verify active adapter connectivity, scopes & sinapsai bridge
 *   bun run cli config [stdio|http]       -> print ready-to-paste mcp.json snippet
 */
import { randomBytes } from 'node:crypto';
import { ALL_SCOPES, sha256Hex } from '@nexus-mcp/guards';
import { getSinapsAiBridgeStatus } from './gateway-bridge.ts';
import { createAdapterFromEnv } from './server.ts';

function usage(): void {
  console.log(`nexus-mcp CLI
Usage:
  bun run cli keygen [label] [scopes]
  bun run cli doctor
  bun run cli config [stdio|http]`);
}

async function cmdKeygen(args: string[]): Promise<void> {
  const label = args[0] ?? 'agent-prod';
  const scopes = args[1] ?? ALL_SCOPES.join(',');
  const rawKey = `nx_${randomBytes(24).toString('base64url')}`;
  const keyHash = sha256Hex(rawKey);
  console.log(
    JSON.stringify(
      {
        label,
        plaintext_key_save_once: rawKey,
        env_entry: `${label}:${keyHash}:${scopes}`,
        authorization_header: `Bearer ${rawKey}`,
      },
      null,
      2,
    ),
  );
}

async function cmdDoctor(): Promise<void> {
  const adapter = createAdapterFromEnv();
  const [health, bridge] = await Promise.all([
    adapter.getHealth(),
    getSinapsAiBridgeStatus(),
  ]);
  const report = {
    adapter: adapter.name,
    site_adapter_mode: process.env.SITE_ADAPTER_MODE ?? 'sqlite',
    health,
    sinapsai: bridge,
    allow_private_webhooks: process.env.ALLOW_PRIVATE_WEBHOOKS === 'true',
    virtual_keys_configured: Boolean(process.env.MCP_VIRTUAL_KEYS?.trim()),
  };
  console.log(JSON.stringify(report, null, 2));
  if (health.status !== 'healthy') {
    process.exit(1);
  }
}

function cmdConfig(args: string[]): void {
  const mode = args[0] ?? 'stdio';
  if (mode === 'http') {
    console.log(
      JSON.stringify(
        {
          mcpServers: {
            'nexus-web-mcp-remote': {
              url: `http://localhost:${process.env.MCP_HTTP_PORT ?? 3100}/mcp`,
              transport: 'streamable-http',
              headers: { Authorization: 'Bearer ${NEXUS_MCP_API_KEY}' },
            },
          },
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          'nexus-web-mcp': {
            command: 'bun',
            args: ['run', 'packages/mcp-server/src/stdio.ts'],
            env: {
              SITE_ADAPTER_MODE: process.env.SITE_ADAPTER_MODE ?? 'sqlite',
              NEXUS_DB_PATH: process.env.NEXUS_DB_PATH ?? './data/nexus.sqlite',
              MCP_STDIO_SCOPES: process.env.MCP_STDIO_SCOPES ?? ALL_SCOPES.join(','),
            },
          },
        },
      },
      null,
      2,
    ),
  );
}

const [, , command, ...rest] = process.argv;
switch (command) {
  case 'keygen':
    await cmdKeygen(rest);
    break;
  case 'doctor':
    await cmdDoctor();
    break;
  case 'config':
    cmdConfig(rest);
    break;
  default:
    usage();
    process.exit(command ? 1 : 0);
}
