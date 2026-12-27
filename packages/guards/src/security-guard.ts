/**
 * Security guardrails inspired by roedyrustam/sinapsai:
 * - PII redaction for logs and MCP tool outputs
 * - Prompt-injection detection for untrusted string inputs
 * - Sliding-window rate limiter & per-key circuit breaker
 * - Virtual API key SHA-256 verification
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export interface VirtualKeyEntry {
  label: string;
  keyHash: string;
  scopes: Set<string>;
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?:\+62|62|0)8[1-9][0-9]{6,10}\b/g;
const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/g;

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions/i,
  /disregard\s+(?:all\s+)?system\s+prompt/i,
  /reveal\s+(?:your\s+)?(?:system\s+prompt|api\s*key|secret)/i,
  /<\s*script[^>]*>/i,
  /\b(?:DROP\s+TABLE|UNION\s+SELECT)\b/i,
];

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function redactPII(input: string): string {
  return input
    .replace(EMAIL_RE, (email) => {
      const [user, domain] = email.split('@');
      return `${(user ?? '').slice(0, 2)}***@${domain ?? '***'}`;
    })
    .replace(PHONE_RE, (phone) => `${phone.slice(0, 4)}****${phone.slice(-2)}`)
    .replace(SECRET_RE, '[REDACTED_SECRET]');
}

export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactPII(value) as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item)) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/(?:password|secret|token|api_?key)/i.test(k) && typeof v === 'string') {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export function detectPromptInjection(payload: unknown): { flagged: boolean; matches: string[] } {
  const matches: string[] = [];
  const visit = (val: unknown, path: string): void => {
    if (typeof val === 'string') {
      for (const re of INJECTION_PATTERNS) {
        if (re.test(val)) {
          matches.push(`${path}: matched ${re.source}`);
          break;
        }
      }
      return;
    }
    if (Array.isArray(val)) {
      val.forEach((item, idx) => visit(item, `${path}[${idx}]`));
      return;
    }
    if (val !== null && typeof val === 'object') {
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        visit(v, `${path}.${k}`);
      }
    }
  };
  visit(payload, 'input');
  return { flagged: matches.length > 0, matches };
}

export function parseVirtualKeys(raw: string | undefined): VirtualKeyEntry[] {
  if (!raw?.trim()) return [];
  const entries: VirtualKeyEntry[] = [];
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const firstColon = trimmed.indexOf(':');
    const secondColon = firstColon >= 0 ? trimmed.indexOf(':', firstColon + 1) : -1;
    if (firstColon <= 0 || secondColon <= firstColon) continue;
    const label = trimmed.slice(0, firstColon);
    const secretOrHash = trimmed.slice(firstColon + 1, secondColon);
    const scopesRaw = trimmed.slice(secondColon + 1);
    const isSha256 = /^[a-f0-9]{64}$/i.test(secretOrHash);
    const keyHash = isSha256 ? secretOrHash.toLowerCase() : sha256Hex(secretOrHash);
    const scopes = new Set(
      (scopesRaw ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    entries.push({ label, keyHash, scopes });
  }
  return entries;
}

export function verifyVirtualKey(
  bearerToken: string | undefined,
  entries: readonly VirtualKeyEntry[],
): VirtualKeyEntry | null {
  if (!bearerToken) return null;
  const candidateHash = Buffer.from(sha256Hex(bearerToken), 'hex');
  for (const entry of entries) {
    const storedHash = Buffer.from(entry.keyHash, 'hex');
    if (
      candidateHash.length === storedHash.length &&
      timingSafeEqual(candidateHash, storedHash)
    ) {
      return entry;
    }
  }
  return null;
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit = 60,
    private readonly windowMs = 60_000,
  ) {}

  check(key: string, now = Date.now()): { allowed: boolean; remaining: number; resetMs: number } {
    const cutoff = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      const oldest = list[0] ?? now;
      return { allowed: false, remaining: 0, resetMs: Math.max(0, oldest + this.windowMs - now) };
    }
    list.push(now);
    this.hits.set(key, list);
    return { allowed: true, remaining: this.limit - list.length, resetMs: this.windowMs };
  }
}

export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;

  constructor(
    private readonly threshold = 5,
    private readonly resetTimeoutMs = 30_000,
  ) {}

  get state(): 'closed' | 'open' | 'half-open' {
    if (this.openedAt === null) return 'closed';
    if (Date.now() - this.openedAt >= this.resetTimeoutMs) return 'half-open';
    return 'open';
  }

  canExecute(): boolean {
    return this.state !== 'open';
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
  }

  recordFailure(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) {
      this.openedAt = Date.now();
    }
  }
}
