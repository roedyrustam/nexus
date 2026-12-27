# Entity-Relationship Diagram (ERD) — `nexus-web-mcp`

Skema database dirancang identik secara konseptual antara **SQLite (`bun:sqlite`)** di mode dev dan **PostgreSQL (Supabase / Neon)** di mode produksi.

## 1. Diagram ERD

```mermaid
erDiagram
    USERS ||--o{ AUDIT_LOGS : triggers
    USERS ||--o{ API_KEYS : owns
    USERS {
        text id PK
        text email UK
        text name
        text role "viewer | editor | admin"
        text status "active | deleted"
        text created_at
    }
    API_KEYS {
        text id PK
        text user_id FK
        text name
        text key_hash UK
        text scopes_json
        integer rate_limit_per_min
        text revoked_at
        text created_at
    }
    PAGES {
        text id PK
        text slug UK
        text title
        text body_md
        text status "draft | published | archived"
        text seo_title
        text seo_description
        text updated_at
    }
    MENUS {
        text id PK
        text key UK
        text items_json
        text updated_at
    }
    DATA_RECORDS {
        text id PK
        text collection
        text external_id
        text payload_json
        text updated_at
    }
    SYNC_JOBS {
        text id PK
        text direction "import | export | webhook"
        text target
        text status "pending | completed | failed"
        integer record_count
        text summary
        text created_at
    }
    SETTINGS {
        text key PK
        text value_json
        text updated_at
    }
    IDEMPOTENCY_KEYS {
        text key PK
        text tool_name
        text response_json
        text created_at
    }
    AUDIT_LOGS {
        text id PK
        text actor
        text tool_name
        text scope
        text status "ok | dry_run | denied | error"
        text summary
        text created_at
    }
```

## 2. Referensi DDL PostgreSQL (Produksi)

```sql
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body_md TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS menus (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS data_records (
  id TEXT PRIMARY KEY,
  collection TEXT NOT NULL,
  external_id TEXT,
  payload_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (collection, external_id)
);

CREATE TABLE IF NOT EXISTS sync_jobs (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('import', 'export', 'webhook')),
  target TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  record_count INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  tool_name TEXT NOT NULL,
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  scope TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'dry_run', 'denied', 'error')),
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_data_records_collection ON data_records(collection);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_jobs_created_at ON sync_jobs(created_at DESC);
```

> Implementasi lokal zero-setup berada di `packages/adapter-sdk/src/sqlite-store.ts` menggunakan `bun:sqlite`.
