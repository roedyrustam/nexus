import { describe, expect, it } from 'bun:test';
import { WordPressSiteAdapter, signWebhookPayload } from '@nexus-mcp/adapter-sdk';
import { parseVirtualKeys, sha256Hex, validateWebhookUrl, verifyVirtualKey } from '@nexus-mcp/guards';

describe('SSRF guard & virtual key colon parsing', () => {
  it('blocks loopback, private RFC1918, metadata IPs, and non-http protocols', () => {
    expect(validateWebhookUrl('http://127.0.0.1:3000/hook').allowed).toBe(false);
    expect(validateWebhookUrl('http://localhost:8080/hook').allowed).toBe(false);
    expect(validateWebhookUrl('http://169.254.169.254/latest/meta-data/').allowed).toBe(false);
    expect(validateWebhookUrl('http://10.0.0.5/internal').allowed).toBe(false);
    expect(validateWebhookUrl('http://192.168.1.10/hook').allowed).toBe(false);
    expect(validateWebhookUrl('file:///etc/passwd').allowed).toBe(false);
    expect(validateWebhookUrl('https://kausa.co.id/webhook').allowed).toBe(true);
    expect(validateWebhookUrl('http://127.0.0.1:3000/hook', { allowPrivate: true }).allowed).toBe(
      true,
    );
  });

  it('preserves colon-containing RBAC scopes in parseVirtualKeys', () => {
    const raw = 'ops:secret123:cms:read,cms:write,data:read';
    const parsed = parseVirtualKeys(raw);
    expect(parsed.length).toBe(1);
    const matched = verifyVirtualKey('secret123', parsed);
    expect(matched).not.toBeNull();
    expect(matched?.scopes.has('cms:read')).toBe(true);
    expect(matched?.scopes.has('cms:write')).toBe(true);
    expect(matched?.scopes.has('data:read')).toBe(true);
    expect(parsed[0]?.keyHash).toBe(sha256Hex('secret123'));
  });
});

describe('WordPressSiteAdapter & HMAC signing', () => {
  it('defaults to read-only mode and blocks mutations without credentials', async () => {
    const wp = new WordPressSiteAdapter({ baseUrl: 'https://kausa.co.id' });
    expect(wp.isReadOnly).toBe(true);
    await expect(
      wp.upsertPage({ slug: 'test', title: 'Test', body_md: 'Body' }),
    ).rejects.toThrow('read-only');
    await expect(wp.deletePage('test')).rejects.toThrow('read-only');
  });

  it('computes deterministic HMAC-SHA256 signatures for outbound webhooks', () => {
    const sig1 = signWebhookPayload('{"event":"sync"}', 'my-secret');
    const sig2 = signWebhookPayload('{"event":"sync"}', 'my-secret');
    const sig3 = signWebhookPayload('{"event":"other"}', 'my-secret');
    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(sig3);
    expect(sig1.length).toBe(64);
  });
});
