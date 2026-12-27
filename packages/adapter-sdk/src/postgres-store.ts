import { SQL } from 'bun';
import type {
  AuditLogRecord,
  DataRecord,
  MenuItem,
  MenuRecord,
  PageRecord,
  PageStatus,
  SiteAdapter,
  SiteHealth,
  SiteMetrics,
  SyncJobRecord,
  TableSchemaInfo,
  UpsertPageInput,
  UserRecord,
  UserRole,
} from './types.ts';

const STARTED_AT = Date.now();

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/**
 * Zero-dependency PostgreSQL adapter powered by Bun native `SQL`.
 * Drop-in production replacement for SqliteSiteAdapter via `SITE_ADAPTER_MODE=postgres`.
 */
export class PostgresSiteAdapter implements SiteAdapter {
  readonly name = 'postgres-bun-sql';
  readonly sql: SQL;

  constructor(databaseUrl: string) {
    if (!databaseUrl?.trim()) {
      throw new Error('PostgresSiteAdapter requires DATABASE_URL.');
    }
    this.sql = new SQL(databaseUrl);
  }

  async migrate(): Promise<void> {
    await this.sql.unsafe(`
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
    `);
  }

  async listPages(filter?: { status?: PageStatus; query?: string }): Promise<PageRecord[]> {
    if (filter?.status && filter?.query?.trim()) {
      const like = `%${filter.query.trim()}%`;
      return (await this.sql`
        SELECT id, slug, title, body_md, status, seo_title, seo_description, updated_at::text
        FROM pages
        WHERE status = ${filter.status}
          AND (title ILIKE ${like} OR slug ILIKE ${like} OR body_md ILIKE ${like})
        ORDER BY updated_at DESC
      `) as PageRecord[];
    }
    if (filter?.status) {
      return (await this.sql`
        SELECT id, slug, title, body_md, status, seo_title, seo_description, updated_at::text
        FROM pages WHERE status = ${filter.status} ORDER BY updated_at DESC
      `) as PageRecord[];
    }
    if (filter?.query?.trim()) {
      const like = `%${filter.query.trim()}%`;
      return (await this.sql`
        SELECT id, slug, title, body_md, status, seo_title, seo_description, updated_at::text
        FROM pages
        WHERE title ILIKE ${like} OR slug ILIKE ${like} OR body_md ILIKE ${like}
        ORDER BY updated_at DESC
      `) as PageRecord[];
    }
    return (await this.sql`
      SELECT id, slug, title, body_md, status, seo_title, seo_description, updated_at::text
      FROM pages ORDER BY updated_at DESC
    `) as PageRecord[];
  }

  async getPage(slugOrId: string): Promise<PageRecord | null> {
    const rows = (await this.sql`
      SELECT id, slug, title, body_md, status, seo_title, seo_description, updated_at::text
      FROM pages WHERE slug = ${slugOrId} OR id = ${slugOrId} LIMIT 1
    `) as PageRecord[];
    return rows[0] ?? null;
  }

  async upsertPage(input: UpsertPageInput): Promise<PageRecord> {
    const id = makeId('pg');
    const status = input.status ?? 'draft';
    const seoTitle = input.seo_title ?? input.title;
    const seoDesc = input.seo_description ?? '';
    const rows = (await this.sql`
      INSERT INTO pages (id, slug, title, body_md, status, seo_title, seo_description, updated_at)
      VALUES (${id}, ${input.slug}, ${input.title}, ${input.body_md}, ${status}, ${seoTitle}, ${seoDesc}, NOW())
      ON CONFLICT (slug) DO UPDATE SET
        title = EXCLUDED.title,
        body_md = EXCLUDED.body_md,
        status = EXCLUDED.status,
        seo_title = EXCLUDED.seo_title,
        seo_description = EXCLUDED.seo_description,
        updated_at = NOW()
      RETURNING id, slug, title, body_md, status, seo_title, seo_description, updated_at::text
    `) as PageRecord[];
    return rows[0] as PageRecord;
  }

  async deletePage(slugOrId: string): Promise<{ deleted: boolean; page: PageRecord | null }> {
    const existing = await this.getPage(slugOrId);
    if (!existing) return { deleted: false, page: null };
    await this.sql`DELETE FROM pages WHERE id = ${existing.id}`;
    return { deleted: true, page: existing };
  }

  async upsertMenu(key: string, items: MenuItem[]): Promise<MenuRecord> {
    const id = makeId('mnu');
    const json = JSON.stringify(items);
    const rows = (await this.sql`
      INSERT INTO menus (id, key, items_json, updated_at)
      VALUES (${id}, ${key}, ${json}::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET items_json = EXCLUDED.items_json, updated_at = NOW()
      RETURNING id, key, updated_at::text
    `) as Array<{ id: string; key: string; updated_at: string }>;
    return { id: rows[0]?.id ?? id, key, items, updated_at: rows[0]?.updated_at ?? new Date().toISOString() };
  }

  async listMenus(): Promise<MenuRecord[]> {
    const rows = (await this.sql`
      SELECT id, key, items_json, updated_at::text FROM menus ORDER BY key ASC
    `) as Array<{ id: string; key: string; items_json: MenuItem[]; updated_at: string }>;
    return rows.map((r) => ({ id: r.id, key: r.key, items: r.items_json, updated_at: r.updated_at }));
  }

  async inspectSchema(): Promise<TableSchemaInfo[]> {
    const rows = (await this.sql`
      SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position
    `) as Array<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>;
    const map = new Map<string, TableSchemaInfo['columns']>();
    for (const r of rows) {
      const cols = map.get(r.table_name) ?? [];
      cols.push({ name: r.column_name, type: r.data_type, notnull: r.is_nullable === 'NO' });
      map.set(r.table_name, cols);
    }
    return Array.from(map.entries()).map(([table, columns]) => ({ table, columns }));
  }

  async exportRecords(collection: string): Promise<DataRecord[]> {
    const rows = (await this.sql`
      SELECT id, collection, external_id, payload_json, updated_at::text
      FROM data_records WHERE collection = ${collection} ORDER BY updated_at DESC
    `) as Array<{
      id: string;
      collection: string;
      external_id: string | null;
      payload_json: Record<string, unknown>;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      collection: r.collection,
      external_id: r.external_id,
      payload: r.payload_json,
      updated_at: r.updated_at,
    }));
  }

  async importRecords(
    collection: string,
    records: Array<{ external_id?: string; payload: Record<string, unknown> }>,
  ): Promise<SyncJobRecord> {
    for (const rec of records) {
      await this.sql`
        INSERT INTO data_records (id, collection, external_id, payload_json, updated_at)
        VALUES (${makeId('rec')}, ${collection}, ${rec.external_id ?? makeId('ext')}, ${JSON.stringify(rec.payload)}::jsonb, NOW())
        ON CONFLICT (collection, external_id) DO UPDATE SET
          payload_json = EXCLUDED.payload_json,
          updated_at = NOW()
      `;
    }
    return this.recordSyncJob({
      direction: 'import',
      target: collection,
      status: 'completed',
      record_count: records.length,
      summary: `Imported ${records.length} record(s) into '${collection}'`,
    });
  }

  async recordSyncJob(job: Omit<SyncJobRecord, 'id' | 'created_at'>): Promise<SyncJobRecord> {
    const id = makeId('sync');
    const rows = (await this.sql`
      INSERT INTO sync_jobs (id, direction, target, status, record_count, summary, created_at)
      VALUES (${id}, ${job.direction}, ${job.target}, ${job.status}, ${job.record_count}, ${job.summary}, NOW())
      RETURNING id, direction, target, status, record_count, summary, created_at::text
    `) as SyncJobRecord[];
    return rows[0] as SyncJobRecord;
  }

  async listSyncJobs(limit = 20): Promise<SyncJobRecord[]> {
    const safeLimit = Math.max(1, Math.min(limit, 100));
    return (await this.sql`
      SELECT id, direction, target, status, record_count, summary, created_at::text
      FROM sync_jobs ORDER BY created_at DESC LIMIT ${safeLimit}
    `) as SyncJobRecord[];
  }

  async listUsers(): Promise<UserRecord[]> {
    return (await this.sql`
      SELECT id, email, name, role, status, created_at::text FROM users ORDER BY created_at DESC
    `) as UserRecord[];
  }

  async updateUserRole(userId: string, role: UserRole): Promise<UserRecord | null> {
    const rows = (await this.sql`
      UPDATE users SET role = ${role} WHERE id = ${userId}
      RETURNING id, email, name, role, status, created_at::text
    `) as UserRecord[];
    return rows[0] ?? null;
  }

  async deleteUserAccount(emailOrId: string): Promise<{ deleted: boolean; userId?: string }> {
    const rows = (await this.sql`
      SELECT id FROM users WHERE id = ${emailOrId} OR email = ${emailOrId} LIMIT 1
    `) as Array<{ id: string }>;
    const existing = rows[0];
    if (!existing) return { deleted: false };
    await this.sql`
      UPDATE users SET email = ${`deleted_${existing.id}@redacted.invalid`}, name = '[deleted]', status = 'deleted'
      WHERE id = ${existing.id}
    `;
    return { deleted: true, userId: existing.id };
  }

  async getSettings(): Promise<Record<string, unknown>> {
    const rows = (await this.sql`SELECT key, value_json FROM settings`) as Array<{
      key: string;
      value_json: unknown;
    }>;
    const out: Record<string, unknown> = {};
    for (const r of rows) out[r.key] = r.value_json;
    return out;
  }

  async updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    for (const [k, v] of Object.entries(patch)) {
      await this.sql`
        INSERT INTO settings (key, value_json, updated_at)
        VALUES (${k}, ${JSON.stringify(v)}::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()
      `;
    }
    return this.getSettings();
  }

  async appendAuditLog(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<AuditLogRecord> {
    const id = makeId('aud');
    const rows = (await this.sql`
      INSERT INTO audit_logs (id, actor, tool_name, scope, status, summary, created_at)
      VALUES (${id}, ${entry.actor}, ${entry.tool_name}, ${entry.scope}, ${entry.status}, ${entry.summary}, NOW())
      RETURNING id, actor, tool_name, scope, status, summary, created_at::text
    `) as AuditLogRecord[];
    return rows[0] as AuditLogRecord;
  }

  async listAuditLogs(limit = 30): Promise<AuditLogRecord[]> {
    const safeLimit = Math.max(1, Math.min(limit, 200));
    return (await this.sql`
      SELECT id, actor, tool_name, scope, status, summary, created_at::text
      FROM audit_logs ORDER BY created_at DESC LIMIT ${safeLimit}
    `) as AuditLogRecord[];
  }

  async getIdempotentResult(key: string): Promise<unknown | null> {
    const rows = (await this.sql`
      SELECT response_json FROM idempotency_keys WHERE key = ${key} LIMIT 1
    `) as Array<{ response_json: unknown }>;
    return rows[0]?.response_json ?? null;
  }

  async saveIdempotentResult(key: string, toolName: string, response: unknown): Promise<void> {
    await this.sql`
      INSERT INTO idempotency_keys (key, tool_name, response_json, created_at)
      VALUES (${key}, ${toolName}, ${JSON.stringify(response)}::jsonb, NOW())
      ON CONFLICT (key) DO NOTHING
    `;
  }

  async getHealth(): Promise<SiteHealth> {
    try {
      await this.sql`SELECT 1 AS ok`;
      return {
        status: 'healthy',
        adapter: this.name,
        uptime_sec: Math.floor((Date.now() - STARTED_AT) / 1000),
        db_ok: true,
        timestamp: new Date().toISOString(),
      };
    } catch {
      return {
        status: 'degraded',
        adapter: this.name,
        uptime_sec: Math.floor((Date.now() - STARTED_AT) / 1000),
        db_ok: false,
        timestamp: new Date().toISOString(),
      };
    }
  }

  async getMetrics(): Promise<SiteMetrics> {
    const rows = (await this.sql`
      SELECT
        (SELECT COUNT(*)::int FROM pages) AS pages_total,
        (SELECT COUNT(*)::int FROM pages WHERE status = 'published') AS pages_published,
        (SELECT COUNT(*)::int FROM data_records) AS data_records_total,
        (SELECT COUNT(*)::int FROM sync_jobs) AS sync_jobs_total,
        (SELECT COUNT(*)::int FROM users WHERE status = 'active') AS users_active,
        (SELECT COUNT(*)::int FROM audit_logs) AS audit_events_total,
        (SELECT COUNT(*)::int FROM audit_logs WHERE status IN ('error', 'denied')) AS errors_recent
    `) as SiteMetrics[];
    return rows[0] as SiteMetrics;
  }

  async listErrorLogs(limit = 20): Promise<AuditLogRecord[]> {
    const safeLimit = Math.max(1, Math.min(limit, 100));
    return (await this.sql`
      SELECT id, actor, tool_name, scope, status, summary, created_at::text
      FROM audit_logs WHERE status IN ('error', 'denied') ORDER BY created_at DESC LIMIT ${safeLimit}
    `) as AuditLogRecord[];
  }
}
