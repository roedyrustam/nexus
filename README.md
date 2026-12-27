# `nexus-web-mcp`

Starter monorepo hybrid **MCP (Model Context Protocol v1.x)** untuk mengontrol website dan mengelola pertukaran data langsung melalui perintah pada AI agent — menggabungkan pola terbaik dari:

- **[`roedyrustam/osmium`](https://github.com/roedyrustam/osmium)** — Guardrails deterministik, runtime JSON-Schema validator, dry-run approval, `idempotency_key`, dan kontrak `mcp.json`.
- **[`roedyrustam/sinapsai`](https://github.com/roedyrustam/sinapsai)** — AI Gateway & Control Plane (`sinapsai`), Virtual API Keys, PII redaction, prompt-injection firewall, rate limiter, dan Streamable HTTP MCP.
- **[`roedyrustam/centaury`](https://github.com/roedyrustam/centaury)** — Bun-native fullstack engine, zero-hydration dashboard UI, SSE live events, REST bridge API, dan Legal Trio (`/privacy`, `/terms`, `/delete-account`).

## Quickstart

```bash
bun install
cp .env.example .env
bun test
```

- Jalankan website contoh: `bun run dev:web` (`http://localhost:3000`)
- Jalankan MCP server lokal (`stdio`): `bun run dev:mcp:stdio`
- Jalankan MCP server remote (`Streamable HTTP`): `bun run dev:mcp:http` (`http://localhost:3100/mcp`)

Lihat dokumentasi lengkap di [PRD.md](./PRD.md), [ERD.md](./ERD.md), [BLUEPRINT.md](./BLUEPRINT.md), dan [DOCUMENTATION.md](./DOCUMENTATION.md).
