# Documentation — `nexus-web-mcp`

## 1. Prasyarat

- **Bun** `>= 1.2` (disarankan `1.4+`)
- Opsional: **Docker** untuk deployment produksi

## 2. Quickstart

```bash
cd c:\2027start
bun install
cp .env.example .env
bun test
```

### Menjalankan Website Contoh (`apps/web-centaury`)
```bash
bun run dev:web
# Buka http://localhost:3000
# Legal Trio: /privacy, /terms, /delete-account
```

### Menjalankan MCP Server (Mode `stdio` untuk Agent IDE)
```bash
bun run dev:mcp:stdio
```

### Menjalankan MCP Server (Mode `Streamable HTTP / SSE` untuk Remote Agent)
```bash
bun run dev:mcp:http
# Health check: http://localhost:3100/health
# MCP endpoint: http://localhost:3100/mcp
```

## 3. Menghubungkan ke AI Agent

Salin konfigurasi dari `mcp.json`:

```json
{
  "mcpServers": {
    "nexus-web-mcp": {
      "command": "bun",
      "args": ["run", "packages/mcp-server/src/stdio.ts"],
      "env": {
        "NEXUS_DB_PATH": "./data/nexus.sqlite",
        "MCP_STDIO_SCOPES": "cms:read,cms:write,data:read,data:write,admin:read,admin:write,analytics:read,delete"
      }
    }
  }
}
```

Untuk mode remote HTTP, sertakan header:
```http
Authorization: Bearer <virtual-api-key>
```

## 4. Menggunakan Adapter untuk Website Eksternal

```ts
import { HttpSiteAdapter } from '@nexus-mcp/adapter-sdk';

const adapter = new HttpSiteAdapter({
  baseUrl: 'https://website-anda.com',
  apiKey: process.env.SITE_API_KEY,
  hmacSecret: process.env.SITE_WEBHOOK_SECRET,
});
```

Set `SITE_ADAPTER_MODE=http` dan `SITE_API_URL=https://website-anda.com` di `.env` agar MCP server langsung mengontrol website eksternal Anda tanpa mengubah kode tool.

## 5. Keamanan & Operasional

- Semua mutasi wajib menyertakan `idempotency_key` unik (mencegah duplikasi saat retry agent).
- `site_delete_page` berjalan dalam mode `dry_run: true` secara default.
- Output `admin_list_users` & `analytics_error_logs` otomatis melewati redaksi PII (`redactPII`).
- Input string disaring terhadap pola prompt-injection umum.
- Gunakan `docker compose --profile prod up -d` untuk menyalakan app bersama PostgreSQL & Redis.
