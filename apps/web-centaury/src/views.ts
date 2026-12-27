import type { AuditLogRecord, PageRecord, SiteMetrics, SyncJobRecord } from '@nexus-mcp/adapter-sdk';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function layout(title: string, activePath: string, content: string): string {
  const nav = [
    { href: '/', label: 'Dashboard' },
    { href: '/privacy', label: 'Privacy' },
    { href: '/terms', label: 'Terms' },
    { href: '/delete-account', label: 'Delete Account' },
  ]
    .map(
      (item) =>
        `<a href="${item.href}" class="${activePath === item.href ? 'nav-link active' : 'nav-link'}">${item.label}</a>`,
    )
    .join('');

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} — Nexus Web MCP</title>
  <style>
    :root {
      --bg: #fafafa;
      --surface: #ffffff;
      --border: #e4e4e7;
      --text: #09090b;
      --muted: #52525b;
      --accent: #18181b;
      --ok: #15803d;
      --ok-bg: #f0fdf4;
      --warn: #b45309;
      --danger: #b91c1c;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    header {
      background: var(--surface);
      border-bottom: 1px solid var(--border);
    }
    .wrap { max-width: 1080px; margin: 0 auto; padding: 0 20px; }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 56px;
      gap: 16px;
    }
    .brand { font-weight: 700; letter-spacing: -0.02em; font-size: 15px; }
    nav { display: flex; gap: 4px; flex-wrap: wrap; }
    .nav-link {
      color: var(--muted);
      text-decoration: none;
      font-size: 13px;
      padding: 6px 10px;
      border-radius: 6px;
      border: 1px solid transparent;
    }
    .nav-link:hover, .nav-link:focus-visible {
      color: var(--text);
      background: #f4f4f5;
      outline: none;
    }
    .nav-link.active {
      color: var(--text);
      border-color: var(--border);
      background: var(--surface);
      font-weight: 500;
    }
    main { padding: 28px 0 48px; }
    h1 { font-size: 24px; letter-spacing: -0.02em; margin: 0 0 6px; }
    h2 { font-size: 16px; letter-spacing: -0.01em; margin: 0 0 12px; }
    p.lead { color: var(--muted); margin: 0 0 24px; font-size: 14px; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
      margin-bottom: 24px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px;
    }
    .metric-label { font-size: 12px; color: var(--muted); }
    .metric-value {
      font-size: 26px;
      font-weight: 600;
      margin-top: 4px;
      font-variant-numeric: tabular-nums;
    }
    .badge {
      display: inline-block;
      font-size: 11px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--border);
      color: var(--text);
      background: #f4f4f5;
    }
    .badge.ok { color: var(--ok); background: var(--ok-bg); border-color: #bbf7d0; }
    .badge.denied, .badge.error { color: var(--danger); background: #fef2f2; border-color: #fecaca; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td {
      text-align: left;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    th { font-size: 12px; color: var(--muted); font-weight: 500; }
    tr:last-child td { border-bottom: none; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      background: #f4f4f5;
      padding: 2px 5px;
      border-radius: 4px;
    }
    .section-gap { margin-top: 20px; }
    form.stack { display: flex; flex-direction: column; gap: 12px; max-width: 440px; }
    input[type="text"], input[type="email"] {
      width: 100%;
      padding: 9px 12px;
      border: 1px solid var(--border);
      border-radius: 6px;
      font-size: 14px;
    }
    button.btn {
      padding: 9px 14px;
      border: 1px solid var(--accent);
      background: var(--accent);
      color: #fff;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      width: fit-content;
    }
    button.btn.danger { background: var(--danger); border-color: var(--danger); }
    footer {
      border-top: 1px solid var(--border);
      padding: 16px 0;
      font-size: 12px;
      color: var(--muted);
    }
  </style>
</head>
<body>
  <header>
    <div class="wrap topbar">
      <div class="brand">nexus-web-mcp <span class="badge ok">Centaury + SinapsAI + Osmium</span></div>
      <nav>${nav}</nav>
    </div>
  </header>
  <main class="wrap">${content}</main>
  <footer>
    <div class="wrap">
      Starter kontrol website berbasis MCP — zero-hydration UI, audit log terstruktur, &amp; kepatuhan UU PDP No. 27/2022.
    </div>
  </footer>
</body>
</html>`;
}

export function renderDashboard(input: {
  metrics: SiteMetrics;
  pages: PageRecord[];
  syncJobs: SyncJobRecord[];
  auditLogs: AuditLogRecord[];
}): string {
  const { metrics, pages, syncJobs, auditLogs } = input;
  const pageRows = pages.length
    ? pages
        .map(
          (p) =>
            `<tr><td><code>${escapeHtml(p.slug)}</code></td><td>${escapeHtml(p.title)}</td><td><span class="badge ${p.status === 'published' ? 'ok' : ''}">${escapeHtml(p.status)}</span></td><td>${escapeHtml(p.updated_at)}</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="4">Belum ada halaman.</td></tr>`;

  const syncRows = syncJobs.length
    ? syncJobs
        .map(
          (j) =>
            `<tr><td>${escapeHtml(j.direction)}</td><td><code>${escapeHtml(j.target)}</code></td><td>${j.record_count}</td><td>${escapeHtml(j.summary)}</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="4">Belum ada aktivitas pertukaran data.</td></tr>`;

  const auditRows = auditLogs.length
    ? auditLogs
        .map(
          (a) =>
            `<tr><td><code>${escapeHtml(a.tool_name)}</code></td><td>${escapeHtml(a.actor)}</td><td><span class="badge ${escapeHtml(a.status)}">${escapeHtml(a.status)}</span></td><td>${escapeHtml(a.summary)}</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="4">Belum ada audit log MCP.</td></tr>`;

  return layout(
    'Dashboard',
    '/',
    `<h1>Control Hub Dashboard</h1>
    <p class="lead">Status langsung website yang dikontrol oleh AI agent melalui server MCP.</p>
    <div class="grid">
      <div class="card"><div class="metric-label">Total Halaman</div><div class="metric-value">${metrics.pages_total}</div></div>
      <div class="card"><div class="metric-label">Published</div><div class="metric-value">${metrics.pages_published}</div></div>
      <div class="card"><div class="metric-label">Data Records</div><div class="metric-value">${metrics.data_records_total}</div></div>
      <div class="card"><div class="metric-label">Sync Jobs</div><div class="metric-value">${metrics.sync_jobs_total}</div></div>
      <div class="card"><div class="metric-label">User Aktif</div><div class="metric-value">${metrics.users_active}</div></div>
      <div class="card"><div class="metric-label">Audit Events</div><div class="metric-value">${metrics.audit_events_total}</div></div>
    </div>

    <div class="card">
      <h2>Halaman CMS</h2>
      <table>
        <thead><tr><th>Slug</th><th>Judul</th><th>Status</th><th>Diperbarui</th></tr></thead>
        <tbody>${pageRows}</tbody>
      </table>
    </div>

    <div class="card section-gap">
      <h2>Riwayat Pertukaran Data (Sync Hub)</h2>
      <table>
        <thead><tr><th>Arah</th><th>Target</th><th>Jumlah</th><th>Ringkasan</th></tr></thead>
        <tbody>${syncRows}</tbody>
      </table>
    </div>

    <div class="card section-gap">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px;">
        <h2 style="margin:0;">Audit Log MCP Terbaru</h2>
        <div style="display:flex;gap:8px;align-items:center;">
          <a href="/?audit=all" class="badge">all</a>
          <a href="/?audit=ok" class="badge ok">ok</a>
          <a href="/?audit=dry_run" class="badge">dry_run</a>
          <a href="/?audit=denied" class="badge denied">denied</a>
          <a href="/api/admin/audit.csv" class="badge">Export CSV</a>
        </div>
      </div>
      <table>
        <thead><tr><th>Tool</th><th>Actor</th><th>Status</th><th>Ringkasan</th></tr></thead>
        <tbody>${auditRows}</tbody>
      </table>
    </div>

    <div class="card section-gap">
      <h2>Generator Virtual API Key (SHA-256)</h2>
      <p class="lead" style="margin-bottom:12px;">Buat entri key baru langsung di browser (Web Crypto API) untuk ditempel ke <code>MCP_VIRTUAL_KEYS</code> di <code>.env</code>.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <input id="key-label" type="text" value="agent-bot" style="max-width:180px;" placeholder="label" />
        <button class="btn" type="button" id="gen-key-btn">Generate Key</button>
      </div>
      <pre id="gen-key-out" style="display:none;margin-top:12px;padding:12px;background:#f4f4f5;border:1px solid var(--border);border-radius:6px;overflow:auto;font-size:12px;"></pre>
    </div>
    <script>
      if (window.EventSource) {
        const es = new EventSource('/api/events');
        es.addEventListener('site_updated', () => window.location.reload());
      }
      const btn = document.getElementById('gen-key-btn');
      if (btn && window.crypto && window.crypto.subtle) {
        btn.addEventListener('click', async () => {
          const label = (document.getElementById('key-label').value || 'agent-bot').replace(/[^a-zA-Z0-9_-]/g, '');
          const rawBytes = new Uint8Array(24);
          crypto.getRandomValues(rawBytes);
          const rawKey = 'nx_' + btoa(String.fromCharCode(...rawBytes)).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
          const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawKey));
          const hashHex = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2,'0')).join('');
          const out = document.getElementById('gen-key-out');
          out.style.display = 'block';
          out.textContent = 'Bearer Token (simpan sekali):\\n' + rawKey + '\\n\\nEntri MCP_VIRTUAL_KEYS:\\n' + label + ':' + hashHex + ':cms:read,cms:write,data:read,data:write,analytics:read';
        });
      }
    </script>`,
  );
}

export function renderPrivacyPage(): string {
  return layout(
    'Kebijakan Privasi',
    '/privacy',
    `<h1>Kebijakan Privasi</h1>
    <p class="lead">Selaras dengan UU PDP No. 27/2022 (Indonesia) dan GDPR Art. 13.</p>
    <div class="card">
      <h2>1. Data yang Dikumpulkan</h2>
      <p>Situs ini hanya menyimpan data operasional yang diperlukan untuk manajemen konten, pertukaran data, akun pengguna, dan audit log keamanan MCP.</p>
      <h2>2. Perlindungan PII &amp; Keamanan</h2>
      <p>Output API dan audit log melewati proses redaksi PII otomatis (email, nomor telepon, token/API key). Semua mutasi melalui MCP memerlukan <code>idempotency_key</code> dan autentikasi Virtual API Key.</p>
      <h2>3. Hak Pengguna</h2>
      <p>Anda berhak meminta akses, koreksi, maupun penghapusan data pribadi kapan saja melalui halaman <a href="/delete-account">/delete-account</a>.</p>
    </div>`,
  );
}

export function renderTermsPage(): string {
  return layout(
    'Syarat & Ketentuan',
    '/terms',
    `<h1>Syarat &amp; Ketentuan</h1>
    <p class="lead">Ketentuan penggunaan starter website &amp; antarmuka kontrol MCP.</p>
    <div class="card">
      <h2>1. Penggunaan yang Sah</h2>
      <p>Akses API dan MCP hanya diperbolehkan bagi pemilik atau pihak yang diberi wewenang melalui Virtual API Key dengan scope RBAC yang sesuai.</p>
      <h2>2. Otomasi AI Agent</h2>
      <p>Setiap perintah mutasi yang dijalankan AI agent dicatat pada audit log. Operasi penghapusan halaman menggunakan mode <code>dry_run=true</code> secara default.</p>
      <h2>3. Batasan Tanggung Jawab</h2>
      <p>Starter ini disediakan sebagaimana adanya sebagai fondasi pengembangan. Pemilik sistem bertanggung jawab atas rotasi secret dan konfigurasi produksi.</p>
    </div>`,
  );
}

export function renderDeleteAccountPage(message?: string): string {
  const notice = message
    ? `<p class="badge ok" style="margin-bottom:14px;">${escapeHtml(message)}</p>`
    : '';
  return layout(
    'Hapus Akun & Data',
    '/delete-account',
    `<h1>Hapus Akun &amp; Data</h1>
    <p class="lead">Permintaan penghapusan &amp; anonimisasi data pengguna sesuai GDPR Art. 17 dan UU PDP No. 27/2022.</p>
    <div class="card">
      ${notice}
      <form class="stack" method="POST" action="/api/account/delete">
        <label for="identifier">Email atau User ID</label>
        <input id="identifier" name="identifier" type="text" required placeholder="nama@domain.com atau usr_..." />
        <button class="btn danger" type="submit">Ajukan Penghapusan Permanen</button>
      </form>
    </div>`,
  );
}
