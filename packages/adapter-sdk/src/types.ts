/**
 * Universal Website Adapter SDK contract (@nexus-mcp/adapter-sdk).
 * Allows the same MCP server to control either the local Centaury example site
 * (via SQLite) or any external website (via REST + HMAC webhooks).
 */
export type PageStatus = 'draft' | 'published' | 'archived';
export type UserRole = 'viewer' | 'editor' | 'admin';

export interface PageRecord {
  id: string;
  slug: string;
  title: string;
  body_md: string;
  status: PageStatus;
  seo_title: string;
  seo_description: string;
  updated_at: string;
}

export interface UpsertPageInput {
  slug: string;
  title: string;
  body_md: string;
  status?: PageStatus;
  seo_title?: string;
  seo_description?: string;
}

export interface MenuItem {
  label: string;
  href: string;
}

export interface MenuRecord {
  id: string;
  key: string;
  items: MenuItem[];
  updated_at: string;
}

export interface DataRecord {
  id: string;
  collection: string;
  external_id: string | null;
  payload: Record<string, unknown>;
  updated_at: string;
}

export interface SyncJobRecord {
  id: string;
  direction: 'import' | 'export' | 'webhook';
  target: string;
  status: 'pending' | 'completed' | 'failed';
  record_count: number;
  summary: string;
  created_at: string;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: 'active' | 'deleted';
  created_at: string;
}

export interface AuditLogRecord {
  id: string;
  actor: string;
  tool_name: string;
  scope: string;
  status: 'ok' | 'dry_run' | 'denied' | 'error';
  summary: string;
  created_at: string;
}

export interface TableSchemaInfo {
  table: string;
  columns: Array<{ name: string; type: string; notnull: boolean }>;
}

export interface SiteHealth {
  status: 'healthy' | 'degraded';
  adapter: string;
  uptime_sec: number;
  db_ok: boolean;
  timestamp: string;
}

export interface SiteMetrics {
  pages_total: number;
  pages_published: number;
  data_records_total: number;
  sync_jobs_total: number;
  users_active: number;
  audit_events_total: number;
  errors_recent: number;
}

export interface SiteAdapter {
  readonly name: string;

  // CMS
  listPages(filter?: { status?: PageStatus; query?: string }): Promise<PageRecord[]>;
  getPage(slugOrId: string): Promise<PageRecord | null>;
  upsertPage(input: UpsertPageInput): Promise<PageRecord>;
  deletePage(slugOrId: string): Promise<{ deleted: boolean; page: PageRecord | null }>;
  upsertMenu(key: string, items: MenuItem[]): Promise<MenuRecord>;
  listMenus(): Promise<MenuRecord[]>;

  // Data Sync Hub
  inspectSchema(): Promise<TableSchemaInfo[]>;
  exportRecords(collection: string): Promise<DataRecord[]>;
  importRecords(
    collection: string,
    records: Array<{ external_id?: string; payload: Record<string, unknown> }>,
  ): Promise<SyncJobRecord>;
  recordSyncJob(job: Omit<SyncJobRecord, 'id' | 'created_at'>): Promise<SyncJobRecord>;
  listSyncJobs(limit?: number): Promise<SyncJobRecord[]>;

  // Users, Settings & Audit
  listUsers(): Promise<UserRecord[]>;
  updateUserRole(userId: string, role: UserRole): Promise<UserRecord | null>;
  deleteUserAccount(emailOrId: string): Promise<{ deleted: boolean; userId?: string }>;
  getSettings(): Promise<Record<string, unknown>>;
  updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>>;
  appendAuditLog(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<AuditLogRecord>;
  listAuditLogs(limit?: number): Promise<AuditLogRecord[]>;

  // Idempotency Ledger
  getIdempotentResult(key: string): Promise<unknown | null>;
  saveIdempotentResult(key: string, toolName: string, response: unknown): Promise<void>;

  // Analytics & Health
  getHealth(): Promise<SiteHealth>;
  getMetrics(): Promise<SiteMetrics>;
  listErrorLogs(limit?: number): Promise<AuditLogRecord[]>;
}
