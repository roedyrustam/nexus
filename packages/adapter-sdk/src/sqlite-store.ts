import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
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

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

export class SqliteSiteAdapter implements SiteAdapter {
  readonly name = 'sqlite-local';
  readonly db: Database;

  constructor(dbPath = './data/nexus.sqlite') {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedDefaults();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'admin')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pages (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        body_md TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
        seo_title TEXT NOT NULL DEFAULT '',
        seo_description TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS menus (
        id TEXT PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        items_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS data_records (
        id TEXT PRIMARY KEY,
        collection TEXT NOT NULL,
        external_id TEXT,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (collection, external_id)
      );

      CREATE TABLE IF NOT EXISTS sync_jobs (
        id TEXT PRIMARY KEY,
        direction TEXT NOT NULL CHECK (direction IN ('import', 'export', 'webhook')),
        target TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
        record_count INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS idempotency_keys (
        key TEXT PRIMARY KEY,
        tool_name TEXT NOT NULL,
        response_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        scope TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('ok', 'dry_run', 'denied', 'error')),
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_data_records_collection ON data_records(collection);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sync_jobs_created_at ON sync_jobs(created_at DESC);
    `);
  }

  private seedDefaults(): void {
    const pageCount = (this.db.query('SELECT COUNT(*) as c FROM pages').get() as { c: number }).c;
    if (pageCount === 0) {
      const ts = nowIso();
      this.db
        .query(
          `INSERT INTO pages (id, slug, title, body_md, status, seo_title, seo_description, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'pg_home',
          'home',
          'Nexus Web MCP Control Hub',
          'Website starter terintegrasi yang dikontrol langsung oleh AI agent melalui MCP (Osmium + SinapsAI + Centaury).',
          'published',
          'Nexus Web MCP — Control Hub',
          'Starter monorepo MCP untuk manajemen website dan pertukaran data.',
          ts,
        );
    }

    const userCount = (this.db.query('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    if (userCount === 0) {
      this.db
        .query(
          `INSERT INTO users (id, email, name, role, status, created_at)
           VALUES (?, ?, ?, ?, 'active', ?)`,
        )
        .run('usr_admin', 'admin@example.com', 'Site Admin', 'admin', nowIso());
    }

    const settingCount = (
      this.db.query('SELECT COUNT(*) as c FROM settings').get() as { c: number }
    ).c;
    if (settingCount === 0) {
      const ts = nowIso();
      const defaults: Record<string, unknown> = {
        site_name: 'Nexus Web MCP Starter',
        maintenance_mode: false,
        webhook_enabled: true,
        pii_redaction: true,
      };
      const stmt = this.db.query(
        'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)',
      );
      for (const [k, v] of Object.entries(defaults)) {
        stmt.run(k, JSON.stringify(v), ts);
      }
    }

    const menuCount = (this.db.query('SELECT COUNT(*) as c FROM menus').get() as { c: number }).c;
    if (menuCount === 0) {
      this.db
        .query('INSERT INTO menus (id, key, items_json, updated_at) VALUES (?, ?, ?, ?)')
        .run(
          'mnu_main',
          'main',
          JSON.stringify([
            { label: 'Dashboard', href: '/' },
            { label: 'Privacy', href: '/privacy' },
            { label: 'Terms', href: '/terms' },
            { label: 'Delete Account', href: '/delete-account' },
          ]),
          nowIso(),
        );
    }
  }

  async listPages(filter?: { status?: PageStatus; query?: string }): Promise<PageRecord[]> {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter?.query?.trim()) {
      clauses.push('(title LIKE ? OR slug LIKE ? OR body_md LIKE ?)');
      const like = `%${filter.query.trim()}%`;
      params.push(like, like, like);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.db
      .query(`SELECT * FROM pages ${where} ORDER BY updated_at DESC`)
      .all(...params) as PageRecord[];
  }

  async getPage(slugOrId: string): Promise<PageRecord | null> {
    const row = this.db
      .query('SELECT * FROM pages WHERE slug = ? OR id = ? LIMIT 1')
      .get(slugOrId, slugOrId) as PageRecord | null;
    return row ?? null;
  }

  async upsertPage(input: UpsertPageInput): Promise<PageRecord> {
    const existing = await this.getPage(input.slug);
    const id = existing?.id ?? makeId('pg');
    const updatedAt = nowIso();
    const status = input.status ?? existing?.status ?? 'draft';
    const seoTitle = input.seo_title ?? existing?.seo_title ?? input.title;
    const seoDesc = input.seo_description ?? existing?.seo_description ?? '';

    this.db
      .query(
        `INSERT INTO pages (id, slug, title, body_md, status, seo_title, seo_description, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           title = excluded.title,
           body_md = excluded.body_md,
           status = excluded.status,
           seo_title = excluded.seo_title,
           seo_description = excluded.seo_description,
           updated_at = excluded.updated_at`,
      )
      .run(id, input.slug, input.title, input.body_md, status, seoTitle, seoDesc, updatedAt);

    return (await this.getPage(input.slug)) as PageRecord;
  }

  async deletePage(slugOrId: string): Promise<{ deleted: boolean; page: PageRecord | null }> {
    const existing = await this.getPage(slugOrId);
    if (!existing) return { deleted: false, page: null };
    this.db.query('DELETE FROM pages WHERE id = ?').run(existing.id);
    return { deleted: true, page: existing };
  }

  async upsertMenu(key: string, items: MenuItem[]): Promise<MenuRecord> {
    const updatedAt = nowIso();
    const existing = this.db
      .query('SELECT id FROM menus WHERE key = ?')
      .get(key) as { id: string } | null;
    const id = existing?.id ?? makeId('mnu');
    this.db
      .query(
        `INSERT INTO menus (id, key, items_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET items_json = excluded.items_json, updated_at = excluded.updated_at`,
      )
      .run(id, key, JSON.stringify(items), updatedAt);
    return { id, key, items, updated_at: updatedAt };
  }

  async listMenus(): Promise<MenuRecord[]> {
    const rows = this.db.query('SELECT * FROM menus ORDER BY key ASC').all() as Array<{
      id: string;
      key: string;
      items_json: string;
      updated_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      items: JSON.parse(row.items_json) as MenuItem[],
      updated_at: row.updated_at,
    }));
  }

  async inspectSchema(): Promise<TableSchemaInfo[]> {
    const tables = this.db
      .query(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`,
      )
      .all() as Array<{ name: string }>;
    return tables.map((t) => {
      const cols = this.db.query(`PRAGMA table_info(${t.name})`).all() as Array<{
        name: string;
        type: string;
        notnull: number;
      }>;
      return {
        table: t.name,
        columns: cols.map((c) => ({ name: c.name, type: c.type, notnull: c.notnull === 1 })),
      };
    });
  }

  async exportRecords(collection: string): Promise<DataRecord[]> {
    const rows = this.db
      .query('SELECT * FROM data_records WHERE collection = ? ORDER BY updated_at DESC')
      .all(collection) as Array<{
      id: string;
      collection: string;
      external_id: string | null;
      payload_json: string;
      updated_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      collection: row.collection,
      external_id: row.external_id,
      payload: JSON.parse(row.payload_json) as Record<string, unknown>,
      updated_at: row.updated_at,
    }));
  }

  async importRecords(
    collection: string,
    records: Array<{ external_id?: string; payload: Record<string, unknown> }>,
  ): Promise<SyncJobRecord> {
    const ts = nowIso();
    const stmt = this.db.query(
      `INSERT INTO data_records (id, collection, external_id, payload_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(collection, external_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
    );
    const tx = this.db.transaction(() => {
      for (const rec of records) {
        stmt.run(
          makeId('rec'),
          collection,
          rec.external_id ?? makeId('ext'),
          JSON.stringify(rec.payload),
          ts,
        );
      }
    });
    tx();
    return this.recordSyncJob({
      direction: 'import',
      target: collection,
      status: 'completed',
      record_count: records.length,
      summary: `Imported ${records.length} record(s) into '${collection}'`,
    });
  }

  async recordSyncJob(job: Omit<SyncJobRecord, 'id' | 'created_at'>): Promise<SyncJobRecord> {
    const full: SyncJobRecord = { id: makeId('sync'), created_at: nowIso(), ...job };
    this.db
      .query(
        `INSERT INTO sync_jobs (id, direction, target, status, record_count, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        full.id,
        full.direction,
        full.target,
        full.status,
        full.record_count,
        full.summary,
        full.created_at,
      );
    return full;
  }

  async listSyncJobs(limit = 20): Promise<SyncJobRecord[]> {
    return this.db
      .query('SELECT * FROM sync_jobs ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(limit, 100))) as SyncJobRecord[];
  }

  async listUsers(): Promise<UserRecord[]> {
    return this.db.query('SELECT * FROM users ORDER BY created_at DESC').all() as UserRecord[];
  }

  async updateUserRole(userId: string, role: UserRole): Promise<UserRecord | null> {
    this.db.query('UPDATE users SET role = ? WHERE id = ?').run(role, userId);
    const row = this.db
      .query('SELECT * FROM users WHERE id = ? LIMIT 1')
      .get(userId) as UserRecord | null;
    return row ?? null;
  }

  async deleteUserAccount(emailOrId: string): Promise<{ deleted: boolean; userId?: string }> {
    const existing = this.db
      .query('SELECT id FROM users WHERE id = ? OR email = ? LIMIT 1')
      .get(emailOrId, emailOrId) as { id: string } | null;
    if (!existing) return { deleted: false };
    // GDPR Art. 17 anonymization & soft-delete while preserving audit integrity
    this.db
      .query("UPDATE users SET email = ?, name = '[deleted]', status = 'deleted' WHERE id = ?")
      .run(`deleted_${existing.id}@redacted.invalid`, existing.id);
    return { deleted: true, userId: existing.id };
  }

  async getSettings(): Promise<Record<string, unknown>> {
    const rows = this.db.query('SELECT key, value_json FROM settings').all() as Array<{
      key: string;
      value_json: string;
    }>;
    const out: Record<string, unknown> = {};
    for (const row of rows) {
      out[row.key] = JSON.parse(row.value_json);
    }
    return out;
  }

  async updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const ts = nowIso();
    const stmt = this.db.query(
      `INSERT INTO settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    );
    const tx = this.db.transaction(() => {
      for (const [k, v] of Object.entries(patch)) {
        stmt.run(k, JSON.stringify(v), ts);
      }
    });
    tx();
    return this.getSettings();
  }

  async appendAuditLog(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<AuditLogRecord> {
    const full: AuditLogRecord = { id: makeId('aud'), created_at: nowIso(), ...entry };
    this.db
      .query(
        `INSERT INTO audit_logs (id, actor, tool_name, scope, status, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        full.id,
        full.actor,
        full.tool_name,
        full.scope,
        full.status,
        full.summary,
        full.created_at,
      );
    return full;
  }

  async listAuditLogs(limit = 30): Promise<AuditLogRecord[]> {
    return this.db
      .query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(limit, 200))) as AuditLogRecord[];
  }

  async getIdempotentResult(key: string): Promise<unknown | null> {
    const row = this.db
      .query('SELECT response_json FROM idempotency_keys WHERE key = ? LIMIT 1')
      .get(key) as { response_json: string } | null;
    if (!row) return null;
    return JSON.parse(row.response_json);
  }

  async saveIdempotentResult(key: string, toolName: string, response: unknown): Promise<void> {
    this.db
      .query(
        `INSERT INTO idempotency_keys (key, tool_name, response_json, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO NOTHING`,
      )
      .run(key, toolName, JSON.stringify(response), nowIso());
  }

  async getHealth(): Promise<SiteHealth> {
    const ok = (this.db.query('SELECT 1 as ok').get() as { ok: number }).ok === 1;
    return {
      status: ok ? 'healthy' : 'degraded',
      adapter: this.name,
      uptime_sec: Math.floor((Date.now() - STARTED_AT) / 1000),
      db_ok: ok,
      timestamp: nowIso(),
    };
  }

  async getMetrics(): Promise<SiteMetrics> {
    const count = (sql: string): number =>
      (this.db.query(sql).get() as { c: number }).c;
    return {
      pages_total: count('SELECT COUNT(*) as c FROM pages'),
      pages_published: count("SELECT COUNT(*) as c FROM pages WHERE status = 'published'"),
      data_records_total: count('SELECT COUNT(*) as c FROM data_records'),
      sync_jobs_total: count('SELECT COUNT(*) as c FROM sync_jobs'),
      users_active: count("SELECT COUNT(*) as c FROM users WHERE status = 'active'"),
      audit_events_total: count('SELECT COUNT(*) as c FROM audit_logs'),
      errors_recent: count("SELECT COUNT(*) as c FROM audit_logs WHERE status IN ('error','denied')"),
    };
  }

  async listErrorLogs(limit = 20): Promise<AuditLogRecord[]> {
    return this.db
      .query(
        "SELECT * FROM audit_logs WHERE status IN ('error','denied') ORDER BY created_at DESC LIMIT ?",
      )
      .all(Math.max(1, Math.min(limit, 100))) as AuditLogRecord[];
  }
}
