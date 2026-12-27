# Product Requirements Document (PRD) — `nexus-web-mcp`

> **Versi**: 1.0.0  
> **Status**: Approved (hasil `/brainstorming` + `/grill-me`)  
> **Bahasa Utama**: Bahasa Indonesia (kontrak teknis & kode dalam Bahasa Inggris)

## 1. Ringkasan Eksekutif

**`nexus-web-mcp`** adalah **starter monorepo hybrid** untuk mengontrol website dan mengelola pertukaran data/informasi secara langsung melalui perintah ke AI agent (Antigravity, Cursor, Claude Code, Codex, atau remote agent) lewat **Model Context Protocol (MCP v1.x)**.

Proyek ini menggabungkan kekuatan tiga repositori karya Roedy Rustam:

| Repo Sumber | Peran di `nexus-web-mcp` | Pola Integrasi |
| :--- | :--- | :--- |
| [`roedyrustam/osmium`](https://github.com/roedyrustam/osmium) | Guardrails deterministik, runtime JSON-Schema validator (`argument-validator.ts`), dry-run approval, `idempotency_key`, kontrak `mcp.json` | Adaptasi modul inti ke `@nexus-mcp/guards` |
| [`roedyrustam/sinapsai`](https://github.com/roedyrustam/sinapsai) | AI Gateway & Control Plane (`sinapsai`), Virtual API Keys, PII redaction, prompt-injection guard, rate limiter, circuit breaker, Streamable HTTP MCP | Package `sinapsai` + bridge `@nexus-mcp/server/gateway-bridge` |
| [`roedyrustam/centaury`](https://github.com/roedyrustam/centaury) | Fullstack Bun-native engine, contoh website kontrol, REST bridge API, SSE live feed, UI zero-hydration | Adaptasi pola ke `apps/web-centaury` |

## 2. Masalah & Tujuan

- **Masalah**: Mengelola konten, sinkronisasi data antar layanan, konfigurasi user/role, dan pemantauan kesehatan website sering terpecah di banyak dashboard manual.
- **Tujuan**:
  1. Menyediakan satu antarmuka MCP terstandar agar AI agent dapat mengelola website & bertukar data secara aman hanya lewat perintah natural.
  2. Menyediakan **Adapter SDK** (`@nexus-mcp/adapter-sdk`) sehingga MCP server yang sama dapat mengontrol contoh website Centaury **maupun** website eksternal lain (REST/Webhook/DB).
  3. Menegakkan **Zero-Trust Layered Security** di setiap eksekusi tool agar agent tidak pernah membocorkan PII atau menjalankan aksi destruktif tanpa `idempotency_key` dan `dry_run`.

## 3. Non-Functional Requirements (NFR)

| Aspek | Target |
| :--- | :--- |
| **Runtime** | Bun `>= 1.2` (teruji di Bun `1.4.2`) + TypeScript strict mode |
| **Transport MCP** | Dual transport: `stdio` (agent lokal IDE) dan `Streamable HTTP / SSE` (remote agent) |
| **Data Store** | Dev: SQLite / `bun:sqlite` zero-setup → Prod: PostgreSQL (Supabase / Neon) + Redis/Upstash opsional |
| **Auth Mechanism** | Virtual API Key (Bearer token dengan SHA-256 hash) + RBAC scopes (`cms:read`, `cms:write`, `data:read`, `data:write`, `admin:read`, `admin:write`, `analytics:read`, `delete`) |
| **Security Guardrails** | PII redaction otomatis pada output & log, deteksi prompt-injection pada input, rate limit sliding-window per key, `idempotency_key` wajib untuk mutasi, `dry_run` default untuk delete |
| **Latensi** | Eksekusi tool lokal SQLite `< 20ms` p95 |
| **Deployment Target** | Docker / Node-Bun VPS / Fly.io |

## 4. Cakupan Domain Tools MCP (MVP)

### 4.1 Konten & CMS CRUD
- `site_list_pages` (`cms:read`) — Daftar halaman/artikel dengan filter status & pencarian.
- `site_get_page` (`cms:read`) — Detail konten & metadata SEO per `slug` atau `id`.
- `site_upsert_page` (`cms:write`, `idempotency_key`) — Buat atau perbarui halaman/artikel & metadata SEO.
- `site_delete_page` (`cms:write` + `delete`, `idempotency_key`, `dry_run` default `true`) — Hapus halaman.
- `site_upsert_menu` (`cms:write`, `idempotency_key`) — Perbarui struktur navigasi situs.

### 4.2 Pertukaran Data & Sync Hub
- `data_inspect_schema` (`data:read`) — Inspeksi daftar tabel & kolom website secara defensif (anti-hallucination).
- `data_export` (`data:read`) — Ekspor record dalam format `json` atau `csv` (dengan PII redaction opsional).
- `data_import` (`data:write`, `idempotency_key`) — Impor batch JSON/CSV ke koleksi/record dengan validasi skema.
- `data_trigger_webhook` (`data:write`, `idempotency_key`) — Kirim payload pertukaran data bertanda tangan HMAC-SHA256 ke endpoint eksternal.
- `data_list_sync_jobs` (`data:read`) — Riwayat & status job pertukaran data.

### 4.3 Manajemen User, Role & Config
- `admin_list_users` (`admin:read`) — Daftar user (email/PII tersamarkan bila tidak berizin).
- `admin_update_role` (`admin:write`, `idempotency_key`) — Ubah role user (`viewer`, `editor`, `admin`).
- `admin_get_settings` (`admin:read`) — Baca konfigurasi situs & feature flags.
- `admin_update_settings` (`admin:write`, `idempotency_key`) — Ubah konfigurasi situs/feature flag.
- `admin_get_audit_log` (`admin:read`) — Baca audit log aksi MCP terbaru.

### 4.4 Analitik, Health & Monitoring
- `analytics_health` (`analytics:read`) — Status layanan, uptime, konektivitas DB, dan ringkasan circuit breaker.
- `analytics_metrics` (`analytics:read`) — Jumlah halaman, record sinkronisasi, user, dan pemanggilan tool MCP.
- `analytics_error_logs` (`analytics:read`) — Daftar error terbaru untuk triage cepat agent.

## 5. Kepatuhan Hukum & Privasi (Legal Trio)

Website contoh (`apps/web-centaury`) wajib menyediakan:
1. **`/privacy`** — Kebijakan Privasi (selaras UU PDP No. 27/2022 & GDPR Art. 13).
2. **`/terms`** — Syarat & Ketentuan Layanan.
3. **`/delete-account`** — Alur penghapusan akun & data pengguna (`POST /api/account/delete` — selaras GDPR Art. 17).
