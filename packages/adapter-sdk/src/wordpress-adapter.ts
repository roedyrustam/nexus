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

export interface WordPressAdapterConfig {
  baseUrl: string;
  username?: string;
  applicationPassword?: string;
  timeoutMs?: number;
}

interface WpPostLike {
  id: number;
  slug: string;
  status: string;
  modified?: string;
  modified_gmt?: string;
  title?: { rendered?: string };
  content?: { rendered?: string };
  excerpt?: { rendered?: string };
}

interface WpUserLike {
  id: number;
  name?: string;
  slug?: string;
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function mapWpStatus(status: string): PageStatus {
  if (status === 'publish' || status === 'published') return 'published';
  if (status === 'trash' || status === 'private') return 'archived';
  return 'draft';
}

/**
 * WordPress REST API adapter (`wp-json/wp/v2`) for sites like https://kausa.co.id.
 * Defaults to safe read-only mode when username/applicationPassword are not provided.
 */
export class WordPressSiteAdapter implements SiteAdapter {
  readonly name = 'wordpress-rest';
  private readonly baseUrl: string;
  private readonly authHeader?: string;
  private readonly timeoutMs: number;
  private readonly startedAt = Date.now();
  private readonly auditLogs: AuditLogRecord[] = [];
  private readonly syncJobs: SyncJobRecord[] = [];
  private readonly idempotencyCache = new Map<string, unknown>();

  constructor(config: WordPressAdapterConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = config.timeoutMs ?? 12_000;
    if (config.username && config.applicationPassword) {
      const token = Buffer.from(`${config.username}:${config.applicationPassword}`).toString(
        'base64',
      );
      this.authHeader = `Basic ${token}`;
    }
  }

  get isReadOnly(): boolean {
    return !this.authHeader;
  }

  private assertWritable(): void {
    if (!this.authHeader) {
      throw new Error(
        'WordPressSiteAdapter is in read-only mode. Set WP_APP_USER and WP_APP_PASSWORD to enable mutations.',
      );
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers = new Headers(init.headers);
      headers.set('accept', 'application/json');
      if (init.body) headers.set('content-type', 'application/json');
      if (this.authHeader) headers.set('authorization', this.authHeader);
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`WP REST ${res.status} on ${path}: ${(await res.text()).slice(0, 240)}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private toPageRecord(item: WpPostLike): PageRecord {
    const title = stripHtml(item.title?.rendered ?? item.slug);
    return {
      id: String(item.id),
      slug: item.slug,
      title,
      body_md: stripHtml(item.content?.rendered ?? ''),
      status: mapWpStatus(item.status),
      seo_title: title,
      seo_description: stripHtml(item.excerpt?.rendered ?? '').slice(0, 280),
      updated_at: item.modified_gmt ?? item.modified ?? new Date().toISOString(),
    };
  }

  async listPages(filter?: { status?: PageStatus; query?: string }): Promise<PageRecord[]> {
    const params = new URLSearchParams({ per_page: '20' });
    if (filter?.query?.trim()) params.set('search', filter.query.trim());
    const [pages, posts] = await Promise.all([
      this.request<WpPostLike[]>(`/wp-json/wp/v2/pages?${params.toString()}`),
      this.request<WpPostLike[]>(`/wp-json/wp/v2/posts?${params.toString()}`),
    ]);
    const combined = [...pages, ...posts].map((p) => this.toPageRecord(p));
    return filter?.status ? combined.filter((p) => p.status === filter.status) : combined;
  }

  async getPage(slugOrId: string): Promise<PageRecord | null> {
    if (/^\d+$/.test(slugOrId)) {
      try {
        return this.toPageRecord(await this.request<WpPostLike>(`/wp-json/wp/v2/pages/${slugOrId}`));
      } catch {
        try {
          return this.toPageRecord(
            await this.request<WpPostLike>(`/wp-json/wp/v2/posts/${slugOrId}`),
          );
        } catch {
          return null;
        }
      }
    }
    const qs = `slug=${encodeURIComponent(slugOrId)}`;
    const pages = await this.request<WpPostLike[]>(`/wp-json/wp/v2/pages?${qs}`);
    if (pages[0]) return this.toPageRecord(pages[0]);
    const posts = await this.request<WpPostLike[]>(`/wp-json/wp/v2/posts?${qs}`);
    return posts[0] ? this.toPageRecord(posts[0]) : null;
  }

  async upsertPage(input: UpsertPageInput): Promise<PageRecord> {
    this.assertWritable();
    const existing = await this.getPage(input.slug);
    const wpStatus = input.status === 'published' ? 'publish' : 'draft';
    const path = existing ? `/wp-json/wp/v2/pages/${existing.id}` : '/wp-json/wp/v2/pages';
    const saved = await this.request<WpPostLike>(path, {
      method: 'POST',
      body: JSON.stringify({
        slug: input.slug,
        title: input.title,
        content: input.body_md,
        status: wpStatus,
        excerpt: input.seo_description ?? '',
      }),
    });
    return this.toPageRecord(saved);
  }

  async deletePage(slugOrId: string): Promise<{ deleted: boolean; page: PageRecord | null }> {
    this.assertWritable();
    const existing = await this.getPage(slugOrId);
    if (!existing) return { deleted: false, page: null };
    await this.request(`/wp-json/wp/v2/pages/${existing.id}?force=false`, { method: 'DELETE' });
    return { deleted: true, page: existing };
  }

  async upsertMenu(_key: string, _items: MenuItem[]): Promise<MenuRecord> {
    this.assertWritable();
    throw new Error('Menu mutation requires a WordPress menu plugin REST endpoint.');
  }

  async listMenus(): Promise<MenuRecord[]> {
    return [];
  }

  async inspectSchema(): Promise<TableSchemaInfo[]> {
    const index = await this.request<{ namespaces?: string[]; routes?: Record<string, unknown> }>(
      '/wp-json/',
    );
    const routes = Object.keys(index.routes ?? {}).slice(0, 40);
    return [
      {
        table: 'wp_namespaces',
        columns: (index.namespaces ?? []).map((ns) => ({
          name: ns,
          type: 'namespace',
          notnull: false,
        })),
      },
      {
        table: 'wp_routes_sample',
        columns: routes.map((route) => ({ name: route, type: 'route', notnull: false })),
      },
    ];
  }

  async exportRecords(collection: string): Promise<DataRecord[]> {
    const endpoint = collection === 'pages' ? 'pages' : 'posts';
    const items = await this.request<WpPostLike[]>(`/wp-json/wp/v2/${endpoint}?per_page=20`);
    return items.map((item) => {
      const page = this.toPageRecord(item);
      return {
        id: page.id,
        collection: endpoint,
        external_id: page.slug,
        payload: {
          title: page.title,
          status: page.status,
          excerpt: page.seo_description,
          updated_at: page.updated_at,
        },
        updated_at: page.updated_at,
      };
    });
  }

  async importRecords(): Promise<SyncJobRecord> {
    this.assertWritable();
    throw new Error('Batch import is not enabled for generic WordPress REST adapter yet.');
  }

  async recordSyncJob(job: Omit<SyncJobRecord, 'id' | 'created_at'>): Promise<SyncJobRecord> {
    const full: SyncJobRecord = {
      id: `wpsync_${crypto.randomUUID().slice(0, 8)}`,
      created_at: new Date().toISOString(),
      ...job,
    };
    this.syncJobs.unshift(full);
    return full;
  }

  async listSyncJobs(limit = 20): Promise<SyncJobRecord[]> {
    return this.syncJobs.slice(0, limit);
  }

  async listUsers(): Promise<UserRecord[]> {
    const users = await this.request<WpUserLike[]>('/wp-json/wp/v2/users?per_page=20');
    return users.map((u) => ({
      id: String(u.id),
      email: `${u.slug ?? `user-${u.id}`}@redacted.invalid`,
      name: u.name ?? u.slug ?? `User ${u.id}`,
      role: 'editor',
      status: 'active',
      created_at: new Date().toISOString(),
    }));
  }

  async updateUserRole(): Promise<UserRecord | null> {
    this.assertWritable();
    throw new Error('User role mutation requires WordPress admin capability.');
  }

  async deleteUserAccount(): Promise<{ deleted: boolean; userId?: string }> {
    this.assertWritable();
    throw new Error('User deletion requires WordPress admin capability.');
  }

  async getSettings(): Promise<Record<string, unknown>> {
    const info = await this.request<{ name?: string; description?: string; url?: string; namespaces?: string[] }>(
      '/wp-json/',
    );
    return {
      site_name: info.name ?? '',
      description: info.description ?? '',
      url: info.url ?? this.baseUrl,
      read_only: this.isReadOnly,
      namespaces: info.namespaces ?? [],
    };
  }

  async updateSettings(): Promise<Record<string, unknown>> {
    this.assertWritable();
    throw new Error('Site settings mutation requires WordPress admin capability.');
  }

  async appendAuditLog(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<AuditLogRecord> {
    const full: AuditLogRecord = {
      id: `wpaud_${crypto.randomUUID().slice(0, 8)}`,
      created_at: new Date().toISOString(),
      ...entry,
    };
    this.auditLogs.unshift(full);
    return full;
  }

  async listAuditLogs(limit = 30): Promise<AuditLogRecord[]> {
    return this.auditLogs.slice(0, limit);
  }

  async getIdempotentResult(key: string): Promise<unknown | null> {
    return this.idempotencyCache.get(key) ?? null;
  }

  async saveIdempotentResult(key: string, _toolName: string, response: unknown): Promise<void> {
    this.idempotencyCache.set(key, response);
  }

  async getHealth(): Promise<SiteHealth> {
    try {
      await this.request('/wp-json/');
      return {
        status: 'healthy',
        adapter: this.name,
        uptime_sec: Math.floor((Date.now() - this.startedAt) / 1000),
        db_ok: true,
        timestamp: new Date().toISOString(),
      };
    } catch {
      return {
        status: 'degraded',
        adapter: this.name,
        uptime_sec: Math.floor((Date.now() - this.startedAt) / 1000),
        db_ok: false,
        timestamp: new Date().toISOString(),
      };
    }
  }

  async getMetrics(): Promise<SiteMetrics> {
    const [pages, posts, users] = await Promise.all([
      this.request<WpPostLike[]>('/wp-json/wp/v2/pages?per_page=100'),
      this.request<WpPostLike[]>('/wp-json/wp/v2/posts?per_page=20'),
      this.listUsers(),
    ]);
    const published = [...pages, ...posts].filter((p) => p.status === 'publish').length;
    return {
      pages_total: pages.length + posts.length,
      pages_published: published,
      data_records_total: posts.length,
      sync_jobs_total: this.syncJobs.length,
      users_active: users.length,
      audit_events_total: this.auditLogs.length,
      errors_recent: this.auditLogs.filter((l) => l.status === 'error' || l.status === 'denied')
        .length,
    };
  }

  async listErrorLogs(limit = 20): Promise<AuditLogRecord[]> {
    return this.auditLogs
      .filter((l) => l.status === 'error' || l.status === 'denied')
      .slice(0, limit);
  }
}
