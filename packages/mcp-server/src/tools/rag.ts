import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type ToolRuntimeDeps, defineTool, executeGuardedTool } from '../runtime.ts';

export interface RagDocument {
  id: string;
  source: 'page' | 'data';
  slug_or_key: string;
  title: string;
  text: string;
  tokens: string[];
}

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/**
 * Lightweight zero-dependency in-memory lexical index (TF scoring) so AI agents
 * can index website content and run grounded Q&A without external vector DB setup.
 */
export class SiteKnowledgeIndex {
  private docs: RagDocument[] = [];

  setDocuments(docs: RagDocument[]): void {
    this.docs = docs;
  }

  get count(): number {
    return this.docs.length;
  }

  search(query: string, limit = 5): Array<{ id: string; source: string; slug_or_key: string; title: string; score: number; snippet: string }> {
    const qTokens = Array.from(new Set(tokenize(query)));
    if (qTokens.length === 0 || this.docs.length === 0) return [];
    const scored = this.docs
      .map((doc) => {
        const freq = new Map<string, number>();
        for (const tok of doc.tokens) {
          freq.set(tok, (freq.get(tok) ?? 0) + 1);
        }
        let score = 0;
        const lowerTitle = doc.title.toLowerCase();
        for (const qt of qTokens) {
          const tf = freq.get(qt) ?? 0;
          if (tf > 0) score += 1 + Math.log(tf);
          if (lowerTitle.includes(qt)) score += 2;
        }
        return {
          id: doc.id,
          source: doc.source,
          slug_or_key: doc.slug_or_key,
          title: doc.title,
          score: Number(score.toFixed(3)),
          snippet: doc.text.slice(0, 220),
        };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.max(1, Math.min(limit, 20)));
  }
}

export const sharedKnowledgeIndex = new SiteKnowledgeIndex();

export function registerRagTools(server: McpServer, deps: ToolRuntimeDeps): void {
  defineTool(
    server,
    'rag_index_site',
    'Index website pages (and optional data collection) into the in-memory knowledge index for grounded agent Q&A.',
    {
      collection: z.string().max(100).optional(),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'rag_index_site',
          requiredScopes: ['cms:read'],
          schema: {
            type: 'object',
            properties: { collection: { type: 'string', maxLength: 100 } },
            additionalProperties: false,
          },
        },
        args,
        async () => {
          const pages = await deps.adapter.listPages();
          const docs: RagDocument[] = pages.map((p) => {
            const fullText = `${p.title} ${p.seo_description} ${p.body_md}`;
            return {
              id: p.id,
              source: 'page',
              slug_or_key: p.slug,
              title: p.title,
              text: fullText.trim(),
              tokens: tokenize(fullText),
            };
          });
          if (typeof args.collection === 'string' && args.collection.trim()) {
            const recs = await deps.adapter.exportRecords(args.collection.trim());
            for (const r of recs) {
              const txt = JSON.stringify(r.payload);
              docs.push({
                id: r.id,
                source: 'data',
                slug_or_key: r.external_id ?? r.id,
                title: String(r.payload.name ?? r.payload.title ?? r.external_id ?? r.id),
                text: txt,
                tokens: tokenize(txt),
              });
            }
          }
          sharedKnowledgeIndex.setDocuments(docs);
          return { indexed_documents: docs.length, pages_indexed: pages.length };
        },
      ),
  );

  defineTool(
    server,
    'rag_search',
    'Search indexed website knowledge and return ranked snippets for grounded answers.',
    {
      query: z.string().min(2).max(200),
      limit: z.number().int().min(1).max(20).optional(),
    },
    async (args) =>
      executeGuardedTool(
        deps,
        {
          toolName: 'rag_search',
          requiredScopes: ['cms:read'],
          redactOutput: true,
          schema: {
            type: 'object',
            required: ['query'],
            properties: {
              query: { type: 'string', minLength: 2, maxLength: 200 },
              limit: { type: 'integer', minimum: 1, maximum: 20 },
            },
            additionalProperties: false,
          },
        },
        args,
        async () => ({
          query: String(args.query),
          indexed_total: sharedKnowledgeIndex.count,
          results: sharedKnowledgeIndex.search(
            String(args.query),
            typeof args.limit === 'number' ? args.limit : 5,
          ),
        }),
      ),
  );
}
