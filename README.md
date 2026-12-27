# `nexus-web-mcp`

[![CI](https://github.com/roedyrustam/nexus/actions/workflows/ci.yml/badge.svg)](https://github.com/roedyrustam/nexus/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Runtime: Bun](https://img.shields.io/badge/Runtime-Bun%201.4+-f472b6.svg)](https://bun.sh)
[![MCP: v1.x](https://img.shields.io/badge/MCP-v1.x-10b981.svg)](https://modelcontextprotocol.io)

![nexus-web-mcp Zero-Trust Hybrid MCP Workflow](./docs/assets/mcp-workflow-hero.jpg)

Hybrid **Model Context Protocol (MCP v1.x)** monorepo for controlling websites and synchronizing data directly through AI agents — built with Bun, TypeScript, deterministic zero-trust guardrails, multi-site adapters, and RAG search.

Combines architectural patterns from:

- **[`roedyrustam/osmium`](https://github.com/roedyrustam/osmium)** — Deterministic JSON-Schema argument validator, RBAC scope gates, `dry_run` approval defaults, `idempotency_key` enforcement, and root `mcp.json` contract.
- **[`roedyrustam/sinapsai`](https://github.com/roedyrustam/sinapsai)** — AI Gateway & Control Plane (`sinapsai v4.1`), SHA-256 Virtual API Keys, PII redaction, prompt-injection detection, sliding-window rate limiting, and circuit breaker.
- **[`roedyrustam/centaury`](https://github.com/roedyrustam/centaury)** — Bun-native fullstack web app, interactive Admin UI, SSE live events, REST bridge API, and Legal Trio (`/privacy`, `/terms`, `/delete-account`).

---

## Architecture

```mermaid
flowchart LR
    Agent["AI Agent (Antigravity / Cursor / Claude / Codex / Remote)"]
    Stdio["stdio Transport"]
    Http["Streamable HTTP / SSE Transport"]
    Guards["@nexus-mcp/guards\n(Schema, RBAC, PII, SSRF, Rate Limit)"]
    Server["@nexus-mcp/server\n(20 MCP Tools + Resources + Prompts)"]
    Bridge["SinapsAI Gateway Bridge\n(sinapsai v4.1)"]
    SDK["@nexus-mcp/adapter-sdk\n(SiteRegistry + SiteAdapter)"]
    Stores["SQLite / PostgreSQL /\nHTTP REST / WordPress"]
    WebApp["apps/web-centaury\n(Admin UI + SSE + Legal Trio)"]

    Agent --> Stdio --> Server
    Agent --> Http --> Guards --> Server
    Server --> Guards
    Server --> Bridge
    Server --> SDK
    SDK --> Stores
    WebApp --> Stores
    WebApp --> Http
```

## Monorepo Structure

| Path | Package | Description |
| :--- | :--- | :--- |
| `packages/guards` | `@nexus-mcp/guards` | Zero-dependency JSON-Schema validator, RBAC scope checks, `idempotency_key` & `dry_run` policy gates, Virtual API Key SHA-256 auth, PII redaction (`redactPII` / `redactDeep`), prompt-injection firewall, SSRF webhook guard, rate limiter, and circuit breaker. |
| `packages/adapter-sdk` | `@nexus-mcp/adapter-sdk` | Unified `SiteAdapter` contract with `SiteRegistry` (multi-site routing), `SqliteSiteAdapter`, `PostgresSiteAdapter`, `HttpSiteAdapter`, and `WordPressSiteAdapter`. |
| `packages/mcp-server` | `@nexus-mcp/server` | Dual-transport MCP server (`stdio` + Streamable HTTP/SSE), 20 registered tools, read-response cache, CLI helper, and optional `sinapsai` gateway bridge. |
| `apps/web-centaury` | `web-centaury` | Lightweight Bun-native dashboard & interactive Admin UI, SSE live event stream (`/api/events`), REST bridge API, and Legal Trio (`/privacy`, `/terms`, `/delete-account`). |
| `tests` | — | Unit & integration test suite executed with `bun test`. |

## MCP Tools (20)

| Domain | Tools |
| :--- | :--- |
| **CMS (5)** | `site_list_pages`, `site_get_page`, `site_upsert_page`, `site_delete_page`, `site_upsert_menu` |
| **Data Sync (5)** | `data_inspect_schema`, `data_export`, `data_import`, `data_trigger_webhook`, `data_list_sync_jobs` |
| **Admin (5)** | `admin_list_users`, `admin_update_role`, `admin_get_settings`, `admin_update_settings`, `admin_get_audit_log` |
| **Analytics (3)** | `analytics_health`, `analytics_metrics`, `analytics_error_logs` |
| **RAG (2)** | `rag_index_site`, `rag_search` |

## Security & Guardrails

- **RBAC Scopes** — Enforced per tool across `cms`, `data`, `admin`, `analytics`, and `delete` scopes.
- **Idempotency** — Every mutation requires a unique `idempotency_key` to prevent duplicate writes on agent retries.
- **Dry-Run Default** — Destructive actions (`site_delete_page`) default to `dry_run: true` and return a preview before deleting.
- **PII Redaction & Prompt-Injection Firewall** — Automatic masking of emails, phone numbers, and tokens on sensitive outputs, plus input screening for injection patterns.
- **SSRF Protection** — `validateWebhookUrl` blocks unsafe internal/private targets on outbound webhook calls.
- **Virtual API Keys & Rate Limiting** — SHA-256 hashed Bearer keys (`MCP_VIRTUAL_KEYS`), sliding-window rate limits, and circuit breaker for remote HTTP transport.

## Quickstart

### Prerequisites

- **Bun** `>= 1.2` (`1.4+` recommended)
- **Docker** (optional, for production deployment)

### Local Development

```bash
git clone https://github.com/roedyrustam/nexus.git
cd nexus
bun install
cp .env.example .env
bun test
```

| Command | Description |
| :--- | :--- |
| `bun run dev:web` | Start `apps/web-centaury` (`http://localhost:3000`) |
| `bun run dev:mcp:stdio` | Start local MCP server (`stdio` transport) |
| `bun run dev:mcp:http` | Start remote MCP server (`http://localhost:3100/mcp`) |
| `bun run typecheck` | Run TypeScript type check (`tsc --noEmit`) |
| `bun test` | Run unit & integration tests |
| `bun run check:mcp` | Validate `mcp.json` contract |

### Docker Compose

```bash
# Default (MCP HTTP server + web-centaury with SQLite)
docker compose up -d --build

# Production profile (adds PostgreSQL 17 & Redis 7)
docker compose --profile prod up -d --build
```

## Connect an AI Agent

Copy the configuration from [`mcp.json`](./mcp.json):

```json
{
  "mcpServers": {
    "nexus-web-mcp": {
      "command": "bun",
      "args": ["run", "packages/mcp-server/src/stdio.ts"],
      "env": {
        "NEXUS_DB_PATH": "./data/nexus.sqlite",
        "SITE_ADAPTER_MODE": "sqlite",
        "MCP_STDIO_SCOPES": "cms:read,cms:write,data:read,data:write,admin:read,admin:write,analytics:read,delete"
      }
    },
    "nexus-web-mcp-remote": {
      "url": "http://localhost:3100/mcp",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer ${NEXUS_MCP_API_KEY}"
      }
    }
  }
}
```

## Documentation

- [PRD.md](./PRD.md) — Product requirements & scope
- [ERD.md](./ERD.md) — Database schema & entity relationships
- [BLUEPRINT.md](./BLUEPRINT.md) — Hybrid architecture blueprint
- [DOCUMENTATION.md](./DOCUMENTATION.md) — Operational guide & adapter usage

## License

[MIT](./LICENSE) © 2026 Roedy Rustam
