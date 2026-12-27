import { createHmac } from 'node:crypto';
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

export interface HttpSiteAdapterConfig {
  baseUrl: string;
  apiKey?: string;
  hmacSecret?: string;
  timeoutMs?: number;
}

export function signWebhookPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Generic REST adapter so nexus-web-mcp can control ANY external website
 * exposing the standardized /api/* bridge routes.
 */
export class HttpSiteAdapter implements SiteAdapter {
  readonly name = 'http-remote';
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly idempotencyCache = new Map<string, unknown>();

  constructor(private readonly config: HttpSiteAdapterConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = config.timeoutMs ?? 10_000;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers = new Headers(init.headers);
      headers.set('content-type', 'application/json');
      if (this.config.apiKey) {
        headers.set('authorization', `Bearer ${this.config.apiKey}`);
      }
      if (this.config.hmacSecret && typeof init.body === 'string') {
        headers.set('x-nexus-signature', signWebhookPayload(init.body, this.config.hmacSecret));
      }
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP adapter ${res.status} on ${path}: ${await res.text()}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async listPages(filter?: { status?: PageStatus; query?: string }): Promise<PageRecord[]> {
    const params = new URLSearchParams();
    if (filter?.status) params.set('status', filter.status);
    if (filter?.query) params.set('q', filter.query);
    const qs = params.toString();
    return this.request<PageRecord[]>(`/api/cms/pages${qs ? `?${qs}` : ''}`);
  }

  async getPage(slugOrId: string): Promise<PageRecord | null> {
    return this.request<PageRecord | null>(`/api/cms/pages/${encodeURIComponent(slugOrId)}`);
  }

  async upsertPage(input: UpsertPageInput): Promise<PageRecord> {
    return this.request<PageRecord>('/api/cms/pages', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  }

  async deletePage(slugOrId: string): Promise<{ deleted: boolean; page: PageRecord | null }> {
    return this.request<{ deleted: boolean; page: PageRecord | null }>(
      `/api/cms/pages/${encodeURIComponent(slugOrId)}`,
      { method: 'DELETE' },
    );
  }

  async upsertMenu(key: string, items: MenuItem[]): Promise<MenuRecord> {
    return this.request<MenuRecord>(`/api/cms/menus/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify({ items }),
    });
  }

  async listMenus(): Promise<MenuRecord[]> {
    return this.request<MenuRecord[]>('/api/cms/menus');
  }

  async inspectSchema(): Promise<TableSchemaInfo[]> {
    return this.request<TableSchemaInfo[]>('/api/data/schema');
  }

  async exportRecords(collection: string): Promise<DataRecord[]> {
    return this.request<DataRecord[]>(`/api/data/records/${encodeURIComponent(collection)}`);
  }

  async importRecords(
    collection: string,
    records: Array<{ external_id?: string; payload: Record<string, unknown> }>,
  ): Promise<SyncJobRecord> {
    return this.request<SyncJobRecord>(`/api/data/records/${encodeURIComponent(collection)}`, {
      method: 'POST',
      body: JSON.stringify({ records }),
    });
  }

  async recordSyncJob(job: Omit<SyncJobRecord, 'id' | 'created_at'>): Promise<SyncJobRecord> {
    return this.request<SyncJobRecord>('/api/data/sync-jobs', {
      method: 'POST',
      body: JSON.stringify(job),
    });
  }

  async listSyncJobs(limit = 20): Promise<SyncJobRecord[]> {
    return this.request<SyncJobRecord[]>(`/api/data/sync-jobs?limit=${limit}`);
  }

  async listUsers(): Promise<UserRecord[]> {
    return this.request<UserRecord[]>('/api/admin/users');
  }

  async updateUserRole(userId: string, role: UserRole): Promise<UserRecord | null> {
    return this.request<UserRecord | null>(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  }

  async deleteUserAccount(emailOrId: string): Promise<{ deleted: boolean; userId?: string }> {
    return this.request<{ deleted: boolean; userId?: string }>('/api/account/delete', {
      method: 'POST',
      body: JSON.stringify({ identifier: emailOrId }),
    });
  }

  async getSettings(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('/api/admin/settings');
  }

  async updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  async appendAuditLog(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<AuditLogRecord> {
    return this.request<AuditLogRecord>('/api/admin/audit', {
      method: 'POST',
      body: JSON.stringify(entry),
    });
  }

  async listAuditLogs(limit = 30): Promise<AuditLogRecord[]> {
    return this.request<AuditLogRecord[]>(`/api/admin/audit?limit=${limit}`);
  }

  async getIdempotentResult(key: string): Promise<unknown | null> {
    return this.idempotencyCache.get(key) ?? null;
  }

  async saveIdempotentResult(key: string, _toolName: string, response: unknown): Promise<void> {
    this.idempotencyCache.set(key, response);
  }

  async getHealth(): Promise<SiteHealth> {
    return this.request<SiteHealth>('/api/analytics/health');
  }

  async getMetrics(): Promise<SiteMetrics> {
    return this.request<SiteMetrics>('/api/analytics/metrics');
  }

  async listErrorLogs(limit = 20): Promise<AuditLogRecord[]> {
    return this.request<AuditLogRecord[]>(`/api/analytics/errors?limit=${limit}`);
  }
}
