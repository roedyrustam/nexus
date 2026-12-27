import { SqliteSiteAdapter } from '@nexus-mcp/adapter-sdk';
import { redactDeep } from '@nexus-mcp/guards';
import {
  renderDashboard,
  renderDeleteAccountPage,
  renderPrivacyPage,
  renderTermsPage,
} from './views.ts';

const PORT = Number(process.env.WEB_PORT ?? 3000);
const DB_PATH = process.env.NEXUS_DB_PATH ?? './data/nexus.sqlite';

export function createWebApp(dbPath = DB_PATH) {
  const store = new SqliteSiteAdapter(dbPath);
  const sseClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();

  const broadcast = (event: string, data: Record<string, unknown> = {}): void => {
    const chunk = encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    for (const ctrl of sseClients) {
      try {
        ctrl.enqueue(chunk);
      } catch {
        sseClients.delete(ctrl);
      }
    }
  };

  const html = (body: string, status = 200): Response =>
    new Response(body, {
      status,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });

  const handleRequest = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const { pathname } = url;

    // UI pages + Legal Trio
    if (req.method === 'GET' && pathname === '/') {
      const auditFilter = url.searchParams.get('audit');
      const [metrics, pages, syncJobs, allLogs] = await Promise.all([
        store.getMetrics(),
        store.listPages(),
        store.listSyncJobs(10),
        store.listAuditLogs(40),
      ]);
      const auditLogs =
        auditFilter && auditFilter !== 'all'
          ? allLogs.filter((l) => l.status === auditFilter)
          : allLogs.slice(0, 12);
      return html(renderDashboard({ metrics, pages, syncJobs, auditLogs }));
    }
    if (req.method === 'GET' && pathname === '/privacy') return html(renderPrivacyPage());
    if (req.method === 'GET' && pathname === '/terms') return html(renderTermsPage());
    if (req.method === 'GET' && pathname === '/delete-account') {
      return html(renderDeleteAccountPage());
    }

    // SSE live event stream (Centaury real-time pattern)
    if (req.method === 'GET' && pathname === '/api/events') {
      let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controllerRef = controller;
          sseClients.add(controller);
          controller.enqueue(encoder.encode('event: connected\ndata: {"ok":true}\n\n'));
        },
        cancel() {
          if (controllerRef) sseClients.delete(controllerRef);
        },
      });
      return new Response(stream, {
        headers: {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        },
      });
    }

    // Account deletion (GDPR Art. 17 & UU PDP No. 27/2022)
    if (req.method === 'POST' && pathname === '/api/account/delete') {
      const contentType = req.headers.get('content-type') ?? '';
      let identifier = '';
      if (contentType.includes('application/json')) {
        const body = (await req.json()) as { identifier?: string };
        identifier = body.identifier?.trim() ?? '';
      } else {
        const form = await req.formData();
        identifier = String(form.get('identifier') ?? '').trim();
      }
      const res = await store.deleteUserAccount(identifier);
      await store.appendAuditLog({
        actor: 'public-self-service',
        tool_name: 'account_delete',
        scope: 'privacy',
        status: res.deleted ? 'ok' : 'error',
        summary: res.deleted ? `Anonymized user ${res.userId}` : 'User identifier not found',
      });
      broadcast('site_updated', { resource: 'users' });
      if (contentType.includes('application/json')) {
        return Response.json(res, { status: res.deleted ? 200 : 404 });
      }
      return html(
        renderDeleteAccountPage(
          res.deleted
            ? 'Permintaan diproses: data pengguna telah dianonimisasi.'
            : 'Email atau User ID tidak ditemukan.',
        ),
        res.deleted ? 200 : 404,
      );
    }

    // Standardized REST Bridge API (consumed by HttpSiteAdapter)
    if (req.method === 'GET' && pathname === '/api/cms/pages') {
      const status = url.searchParams.get('status') as 'draft' | 'published' | 'archived' | null;
      const query = url.searchParams.get('q') ?? undefined;
      return Response.json(await store.listPages({ status: status ?? undefined, query }));
    }
    if (req.method === 'PUT' && pathname === '/api/cms/pages') {
      const body = (await req.json()) as Parameters<SqliteSiteAdapter['upsertPage']>[0];
      const page = await store.upsertPage(body);
      broadcast('site_updated', { resource: 'pages' });
      return Response.json(page);
    }
    if (pathname.startsWith('/api/cms/pages/')) {
      const slugOrId = decodeURIComponent(pathname.slice('/api/cms/pages/'.length));
      if (req.method === 'GET') return Response.json(await store.getPage(slugOrId));
      if (req.method === 'DELETE') {
        const deleted = await store.deletePage(slugOrId);
        broadcast('site_updated', { resource: 'pages' });
        return Response.json(deleted);
      }
    }
    if (req.method === 'GET' && pathname === '/api/cms/menus') {
      return Response.json(await store.listMenus());
    }
    if (req.method === 'PUT' && pathname.startsWith('/api/cms/menus/')) {
      const key = decodeURIComponent(pathname.slice('/api/cms/menus/'.length));
      const body = (await req.json()) as { items: Array<{ label: string; href: string }> };
      return Response.json(await store.upsertMenu(key, body.items));
    }

    if (req.method === 'GET' && pathname === '/api/data/schema') {
      return Response.json(await store.inspectSchema());
    }
    if (pathname.startsWith('/api/data/records/')) {
      const collection = decodeURIComponent(pathname.slice('/api/data/records/'.length));
      if (req.method === 'GET') return Response.json(await store.exportRecords(collection));
      if (req.method === 'POST') {
        const body = (await req.json()) as {
          records: Array<{ external_id?: string; payload: Record<string, unknown> }>;
        };
        const job = await store.importRecords(collection, body.records);
        broadcast('site_updated', { resource: 'data_records' });
        return Response.json(job);
      }
    }
    if (pathname === '/api/data/sync-jobs') {
      if (req.method === 'GET') {
        return Response.json(await store.listSyncJobs(Number(url.searchParams.get('limit') ?? 20)));
      }
      if (req.method === 'POST') {
        const body = (await req.json()) as Parameters<SqliteSiteAdapter['recordSyncJob']>[0];
        return Response.json(await store.recordSyncJob(body));
      }
    }

    if (req.method === 'GET' && pathname === '/api/admin/users') {
      return Response.json(redactDeep(await store.listUsers()));
    }
    if (req.method === 'PATCH' && pathname.startsWith('/api/admin/users/') && pathname.endsWith('/role')) {
      const userId = decodeURIComponent(
        pathname.slice('/api/admin/users/'.length, -'/role'.length),
      );
      const body = (await req.json()) as { role: 'viewer' | 'editor' | 'admin' };
      return Response.json(redactDeep(await store.updateUserRole(userId, body.role)));
    }
    if (pathname === '/api/admin/settings') {
      if (req.method === 'GET') return Response.json(await store.getSettings());
      if (req.method === 'PATCH') {
        const body = (await req.json()) as Record<string, unknown>;
        return Response.json(await store.updateSettings(body));
      }
    }
    if (req.method === 'GET' && pathname === '/api/admin/audit.csv') {
      const logs = redactDeep(await store.listAuditLogs(200));
      const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
      const csv = [
        'id,created_at,actor,tool_name,scope,status,summary',
        ...logs.map((l) =>
          [esc(l.id), esc(l.created_at), esc(l.actor), esc(l.tool_name), esc(l.scope), esc(l.status), esc(l.summary)].join(','),
        ),
      ].join('\n');
      return new Response(csv, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="nexus-audit-logs.csv"',
        },
      });
    }
    if (pathname === '/api/admin/audit') {
      if (req.method === 'GET') {
        return Response.json(
          redactDeep(await store.listAuditLogs(Number(url.searchParams.get('limit') ?? 30))),
        );
      }
      if (req.method === 'POST') {
        const body = (await req.json()) as Parameters<SqliteSiteAdapter['appendAuditLog']>[0];
        return Response.json(await store.appendAuditLog(body));
      }
    }

    if (req.method === 'GET' && pathname === '/api/analytics/health') {
      return Response.json(await store.getHealth());
    }
    if (req.method === 'GET' && pathname === '/api/analytics/metrics') {
      return Response.json(await store.getMetrics());
    }
    if (req.method === 'GET' && pathname === '/api/analytics/errors') {
      return Response.json(
        redactDeep(await store.listErrorLogs(Number(url.searchParams.get('limit') ?? 20))),
      );
    }

    return Response.json({ error: 'Not found' }, { status: 404 });
  };

  return { store, handleRequest };
}

if (import.meta.main) {
  const { handleRequest } = createWebApp();
  const server = Bun.serve({ port: PORT, fetch: handleRequest });
  console.log(`[web-centaury] listening on http://localhost:${server.port}`);
}
