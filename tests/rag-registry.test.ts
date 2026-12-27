import { describe, expect, it } from 'bun:test';
import { SiteRegistry, SqliteSiteAdapter } from '@nexus-mcp/adapter-sdk';
import { ReadResponseCache } from '../packages/mcp-server/src/gateway-bridge.ts';
import { SiteKnowledgeIndex } from '../packages/mcp-server/src/tools/rag.ts';
import { createWebApp } from '../apps/web-centaury/src/index.ts';

describe('SiteRegistry, ReadResponseCache, RAG index & Audit CSV', () => {
  it('registers and resolves multiple site adapters', () => {
    const reg = new SiteRegistry();
    reg.register('local', new SqliteSiteAdapter(':memory:'), true);
    reg.register('backup', new SqliteSiteAdapter(':memory:'));
    expect(reg.listIds()).toEqual(['local', 'backup']);
    expect(reg.get().name).toBe('sqlite-local');
    expect(reg.get('backup').name).toBe('sqlite-local');
    expect(() => reg.get('missing')).toThrow('Unknown site_id');
  });

  it('caches and invalidates read responses with TTL', () => {
    const cache = new ReadResponseCache(1000, 10);
    cache.set('site:pages', ['home'], 1000, 100);
    expect(cache.get<string[]>('site:pages', 200)).toEqual(['home']);
    expect(cache.hits).toBe(1);
    expect(cache.get<string[]>('site:pages', 1200)).toBeNull();
    cache.set('site:a', 1, 1000, 100);
    cache.invalidate('site:');
    expect(cache.size).toBe(0);
  });

  it('indexes and ranks documents in SiteKnowledgeIndex', () => {
    const idx = new SiteKnowledgeIndex();
    idx.setDocuments([
      {
        id: '1',
        source: 'page',
        slug_or_key: 'redaksi',
        title: 'Susunan Redaksi Kausa',
        text: 'Tim redaksi independen Luwu Raya.',
        tokens: ['susunan', 'redaksi', 'kausa', 'tim', 'redaksi', 'independen', 'luwu', 'raya'],
      },
      {
        id: '2',
        source: 'page',
        slug_or_key: 'tentang',
        title: 'Tentang Portal',
        text: 'Informasi umum perusahaan.',
        tokens: ['tentang', 'portal', 'informasi', 'umum', 'perusahaan'],
      },
    ]);
    const res = idx.search('redaksi luwu', 5);
    expect(res.length).toBe(1);
    expect(res[0]?.slug_or_key).toBe('redaksi');
  });

  it('exports audit logs as CSV with safe headers', async () => {
    const { store, handleRequest } = createWebApp(':memory:');
    await store.appendAuditLog({
      actor: 'tester',
      tool_name: 'site_list_pages',
      scope: 'cms:read',
      status: 'ok',
      summary: 'Listed pages',
    });
    const res = await handleRequest(new Request('http://localhost/api/admin/audit.csv'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    const text = await res.text();
    expect(text).toContain('id,created_at,actor,tool_name,scope,status,summary');
    expect(text).toContain('site_list_pages');
  });
});
