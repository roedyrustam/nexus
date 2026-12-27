/**
 * Policy enforcement layer combining RBAC scope checks, mandatory idempotency_key
 * on mutating tools, and dry-run defaults on destructive tools (osmium pattern).
 */
export const ALL_SCOPES = [
  'cms:read',
  'cms:write',
  'data:read',
  'data:write',
  'admin:read',
  'admin:write',
  'analytics:read',
  'delete',
] as const;

export type ToolScope = (typeof ALL_SCOPES)[number];

export interface AuthContext {
  actor: string;
  scopes: ReadonlySet<string>;
}

export interface PolicyCheckResult {
  allowed: boolean;
  reason?: string;
}

export function checkScopes(
  auth: AuthContext,
  requiredScopes: readonly ToolScope[],
): PolicyCheckResult {
  if (auth.scopes.has('*')) return { allowed: true };
  const missing = requiredScopes.filter((scope) => !auth.scopes.has(scope));
  if (missing.length > 0) {
    return {
      allowed: false,
      reason: `Forbidden: actor '${auth.actor}' missing scope(s): ${missing.join(', ')}`,
    };
  }
  return { allowed: true };
}

export function requireIdempotencyKey(key: unknown): PolicyCheckResult {
  if (typeof key !== 'string' || key.trim().length < 8) {
    return {
      allowed: false,
      reason: 'Mutating tool requires idempotency_key (string, min length 8).',
    };
  }
  return { allowed: true };
}

export function isDryRun(dryRunFlag: unknown, defaultDryRun = true): boolean {
  if (typeof dryRunFlag === 'boolean') return dryRunFlag;
  return defaultDryRun;
}

export function parseScopesEnv(raw: string | undefined, fallback: readonly string[]): Set<string> {
  const source = raw?.trim() ? raw : fallback.join(',');
  return new Set(
    source
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}
