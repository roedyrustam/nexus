import { HttpSiteAdapter } from './http-adapter.ts';
import { PostgresSiteAdapter } from './postgres-store.ts';
import { SqliteSiteAdapter } from './sqlite-store.ts';
import type { SiteAdapter } from './types.ts';
import { WordPressSiteAdapter } from './wordpress-adapter.ts';

export interface SiteConfig {
  id: string;
  mode: 'sqlite' | 'postgres' | 'http' | 'wordpress';
  url?: string;
  dbPath?: string;
  apiKey?: string;
  hmacSecret?: string;
  username?: string;
  applicationPassword?: string;
}

/**
 * Multi-site adapter registry allowing one MCP server to control multiple websites
 * (e.g. local Centaury hub + kausa.co.id WordPress + external REST sites).
 */
export class SiteRegistry {
  private readonly adapters = new Map<string, SiteAdapter>();
  private defaultId: string;

  constructor(defaultSiteId = 'default', defaultAdapter?: SiteAdapter) {
    this.defaultId = defaultSiteId;
    if (defaultAdapter) {
      this.adapters.set(defaultSiteId, defaultAdapter);
    }
  }

  register(id: string, adapter: SiteAdapter, makeDefault = false): void {
    this.adapters.set(id, adapter);
    if (makeDefault || this.adapters.size === 1) {
      this.defaultId = id;
    }
  }

  get(siteId?: string): SiteAdapter {
    const key = siteId?.trim() || this.defaultId;
    const adapter = this.adapters.get(key);
    if (!adapter) {
      throw new Error(`Unknown site_id '${key}'. Available sites: ${this.listIds().join(', ')}`);
    }
    return adapter;
  }

  listIds(): string[] {
    return Array.from(this.adapters.keys());
  }

  listSummary(): Array<{ id: string; adapter: string; is_default: boolean }> {
    return Array.from(this.adapters.entries()).map(([id, adapter]) => ({
      id,
      adapter: adapter.name,
      is_default: id === this.defaultId,
    }));
  }

  static fromConfigs(configs: readonly SiteConfig[]): SiteRegistry {
    const registry = new SiteRegistry();
    for (const cfg of configs) {
      let adapter: SiteAdapter;
      switch (cfg.mode) {
        case 'postgres':
          adapter = new PostgresSiteAdapter(cfg.url ?? '');
          break;
        case 'wordpress':
          adapter = new WordPressSiteAdapter({
            baseUrl: cfg.url ?? 'https://kausa.co.id',
            username: cfg.username,
            applicationPassword: cfg.applicationPassword,
          });
          break;
        case 'http':
          adapter = new HttpSiteAdapter({
            baseUrl: cfg.url ?? 'http://localhost:3000',
            apiKey: cfg.apiKey,
            hmacSecret: cfg.hmacSecret,
          });
          break;
        default:
          adapter = new SqliteSiteAdapter(cfg.dbPath ?? './data/nexus.sqlite');
          break;
      }
      registry.register(cfg.id, adapter);
    }
    return registry;
  }
}
