import {
  type AuthContext,
  type CircuitBreaker,
  type JsonSchemaNode,
  type SlidingWindowRateLimiter,
  type ToolScope,
  checkScopes,
  detectPromptInjection,
  redactDeep,
  requireIdempotencyKey,
  validateToolArguments,
} from '@nexus-mcp/guards';
import type { SiteAdapter } from '@nexus-mcp/adapter-sdk';

export interface ToolRuntimeDeps {
  adapter: SiteAdapter;
  auth: AuthContext;
  rateLimiter: SlidingWindowRateLimiter;
  circuitBreaker: CircuitBreaker;
}

export interface GuardedToolOptions {
  toolName: string;
  requiredScopes: readonly ToolScope[];
  schema: JsonSchemaNode;
  mutating?: boolean;
  redactOutput?: boolean;
  idempotencyKey?: unknown;
}

export interface McpTextResult {
  [key: string]: unknown;
  isError?: boolean;
  content: Array<{ type: 'text'; text: string }>;
}

export interface ToolRegistrar {
  registerTool(
    name: string,
    config: { description: string; inputSchema: Record<string, unknown> },
    cb: (args: Record<string, unknown>) => Promise<McpTextResult>,
  ): unknown;
}

export function defineTool(
  server: unknown,
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  cb: (args: Record<string, unknown>) => Promise<McpTextResult>,
): void {
  (server as ToolRegistrar).registerTool(name, { description, inputSchema }, cb);
}

function toResult(payload: unknown, isError = false): McpTextResult {
  return {
    isError,
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

export async function executeGuardedTool<T>(
  deps: ToolRuntimeDeps,
  opts: GuardedToolOptions,
  args: unknown,
  handler: () => Promise<T>,
): Promise<McpTextResult> {
  const scopeLabel = opts.requiredScopes.join(',');

  // 1. Circuit breaker
  if (!deps.circuitBreaker.canExecute()) {
    return toResult({ error: 'Circuit breaker is open; retry after cooldown.' }, true);
  }

  // 2. Sliding-window rate limiter
  const rate = deps.rateLimiter.check(deps.auth.actor);
  if (!rate.allowed) {
    await deps.adapter.appendAuditLog({
      actor: deps.auth.actor,
      tool_name: opts.toolName,
      scope: scopeLabel,
      status: 'denied',
      summary: `Rate limit exceeded (retry in ${rate.resetMs}ms)`,
    });
    return toResult({ error: 'Rate limit exceeded', retry_after_ms: rate.resetMs }, true);
  }

  // 3. RBAC scope authorization
  const scopeCheck = checkScopes(deps.auth, opts.requiredScopes);
  if (!scopeCheck.allowed) {
    await deps.adapter.appendAuditLog({
      actor: deps.auth.actor,
      tool_name: opts.toolName,
      scope: scopeLabel,
      status: 'denied',
      summary: scopeCheck.reason ?? 'Forbidden',
    });
    return toResult({ error: scopeCheck.reason }, true);
  }

  // 4. Prompt-injection firewall (sinapsai pattern)
  const injection = detectPromptInjection(args);
  if (injection.flagged) {
    await deps.adapter.appendAuditLog({
      actor: deps.auth.actor,
      tool_name: opts.toolName,
      scope: scopeLabel,
      status: 'denied',
      summary: `Blocked potential prompt injection (${injection.matches[0]})`,
    });
    return toResult(
      { error: 'Input rejected by prompt-injection firewall', matches: injection.matches },
      true,
    );
  }

  // 5. Strict runtime JSON-Schema validation (osmium pattern)
  const validation = validateToolArguments(args, opts.schema);
  if (!validation.valid) {
    return toResult({ error: 'Invalid tool arguments', details: validation.errors }, true);
  }

  // 6. Mandatory idempotency_key for mutations
  let idemKey: string | undefined;
  if (opts.mutating) {
    const idemCheck = requireIdempotencyKey(opts.idempotencyKey);
    if (!idemCheck.allowed) {
      return toResult({ error: idemCheck.reason }, true);
    }
    idemKey = (opts.idempotencyKey as string).trim();
    const cached = await deps.adapter.getIdempotentResult(idemKey);
    if (cached !== null) {
      return toResult({ idempotent_replay: true, idempotency_key: idemKey, result: cached });
    }
  }

  // 7. Execute handler with circuit breaker & audit trail
  try {
    const rawResult = await handler();
    const safeResult = opts.redactOutput ? redactDeep(rawResult) : rawResult;
    if (idemKey) {
      await deps.adapter.saveIdempotentResult(idemKey, opts.toolName, safeResult);
    }
    deps.circuitBreaker.recordSuccess();
    await deps.adapter.appendAuditLog({
      actor: deps.auth.actor,
      tool_name: opts.toolName,
      scope: scopeLabel,
      status:
        safeResult &&
        typeof safeResult === 'object' &&
        'dry_run' in safeResult &&
        (safeResult as { dry_run?: boolean }).dry_run === true
          ? 'dry_run'
          : 'ok',
      summary: idemKey ? `Executed (${idemKey})` : 'Executed',
    });
    return toResult(safeResult);
  } catch (err) {
    deps.circuitBreaker.recordFailure();
    const message = err instanceof Error ? err.message : String(err);
    await deps.adapter.appendAuditLog({
      actor: deps.auth.actor,
      tool_name: opts.toolName,
      scope: scopeLabel,
      status: 'error',
      summary: message.slice(0, 240),
    });
    return toResult({ error: message }, true);
  }
}
