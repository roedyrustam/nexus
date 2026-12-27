# Architecture Blueprint — `nexus-web-mcp`

## 1. Arsitektur Monorepo Hybrid

```mermaid
flowchart LR
    Agent["AI Agent (Antigravity / Cursor / Claude / Codex / Remote)"]
    Stdio["stdio Transport"]
    Http["Streamable HTTP / SSE Transport"]
    Guards["@nexus-mcp/guards\n(osmium + sinapsai)"]
    Server["@nexus-mcp/server\n(18 MCP Tools + Resources + Prompts)"]
    Bridge["SinapsAI Gateway Bridge\n(sinapsai v4.1)"]
    SDK["@nexus-mcp/adapter-sdk\n(SiteAdapter Interface)"]
    SQLite["Local SQLite Store\n(Dev zero-setup)"]
    RemoteSite["External Website\n(REST + HMAC Webhook)"]
    WebApp["apps/web-centaury\n(Example Website + Legal Trio)"]

    Agent --> Stdio --> Server
    Agent --> Http --> Guards --> Server
    Server --> Guards
    Server --> Bridge
    Server --> SDK
    SDK --> SQLite
    SDK --> RemoteSite
    WebApp --> SQLite
    WebApp --> Http
```

## 2. Pemetaan Penggabungan 3 Repo

1. **`roedyrustam/osmium` → `packages/guards/src/argument-validator.ts` & `policy-guard.ts`**:
   - Runtime JSON-Schema-subset validator tanpa dependency tambahan untuk validasi ketat argumen tool MCP.
   - Policy gate untuk scope RBAC, wajib `idempotency_key` pada semua mutasi, dan `dry_run: true` default pada penghapusan data.
   - Kontrak `mcp.json` di root agar langsung terbaca IDE/CLI MCP client.

2. **`roedyrustam/sinapsai` → `packages/guards/src/security-guard.ts` & `packages/mcp-server/src/gateway-bridge.ts`**:
   - Virtual API Key validation berbasis SHA-256 hash (`MCP_VIRTUAL_KEYS`).
   - Sliding-window rate limiter & circuit breaker sederhana per key/tool.
   - PII redaction otomatis (`email`, nomor telepon, token/API key) dan deteksi prompt-injection sebelum tool dieksekusi.
   - Integrasi opsional ke `sinapsai` (`4.1.0`) untuk routing LLM, semantic cache, dan multi-agent bridge bila `SINAPSAI_ENABLE=true`.

3. **`roedyrustam/centaury` → `apps/web-centaury`**:
   - Bun-native HTTP server ultra-ringan dengan SSE event stream (`/api/events`) untuk live update ketika AI agent memodifikasi konten/data.
   - REST bridge API (`/api/cms/pages`, `/api/data/records`, `/api/admin/settings`, `/api/analytics/health`, `/api/account/delete`).
   - Halaman Legal Trio (`/privacy`, `/terms`, `/delete-account`) + dashboard status UI bersih (`1px` crisp borders, `tabular-nums`, kontras WCAG AA).

## 3. Struktur Folder

```text
c:\2027start\
├── apps/web-centaury/     # Contoh website Centaury-style + REST API + Legal Trio
├── packages/guards/       # Validator argumen, policy RBAC, PII redaction, rate limit
├── packages/adapter-sdk/  # Kontrak SiteAdapter, SQLite store, generic HTTP adapter
├── packages/mcp-server/   # Server MCP dual-transport (stdio & Streamable HTTP/SSE)
├── tests/                 # Suite uji unit & integrasi (bun test)
├── Dockerfile             # Multi-stage Bun production image
├── docker-compose.yml     # Stack app + opsional Postgres/Redis
└── mcp.json               # Konfigurasi siap pakai untuk IDE agent
```

## 4. Alur Eksekusi Aman (Zero-Trust Layered)

1. Agent memanggil tool MCP (mis. `site_upsert_page`).
2. Transport memverifikasi Virtual API Key & RBAC scopes (untuk HTTP; mode `stdio` lokal memakai scope konfigurasi env).
3. `security-guard` memeriksa rate limit & mendeteksi pola prompt-injection di string input.
4. `argument-validator` memvalidasi argumen terhadap JSON Schema ketat.
5. `policy-guard` memeriksa apakah mutasi memiliki `idempotency_key` dan apakah hasil sudah pernah disimpan di `idempotency_keys`.
6. Untuk tool destruktif (`site_delete_page`), jika `dry_run !== false`, server mengembalikan **preview perubahan** tanpa menghapus data.
7. Output dibersihkan oleh `redactPII` (bila perlu) dan dicatat ke `audit_logs`.
