/**
 * SSRF guard for outbound webhook / HTTP calls.
 * Blocks loopback, RFC1918 private networks, link-local metadata endpoints,
 * and non-http(s) protocols unless explicitly opted in for local dev.
 */
export interface SsrfCheckResult {
  allowed: boolean;
  reason?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.internal',
]);

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const normalized = host.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80:')
  );
}

export function validateWebhookUrl(
  rawUrl: string,
  options: { allowPrivate?: boolean } = {},
): SsrfCheckResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'Invalid webhook URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { allowed: false, reason: `Blocked protocol '${parsed.protocol}'. Use http or https.` };
  }

  if (options.allowPrivate) {
    return { allowed: true };
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || isPrivateIpv4(host) || isPrivateIpv6(host)) {
    return {
      allowed: false,
      reason: `SSRF guard blocked private/loopback host '${host}'.`,
    };
  }

  return { allowed: true };
}
