/**
 * Optional SinapsAI Control Plane bridge (sinapsai v4.1.0).
 * Keeps the starter zero-overhead when SINAPSAI_ENABLE is not set, while exposing
 * a clean hook to attach multi-provider LLM routing, semantic cache, and McpBridge.
 */
export interface GatewayBridgeStatus {
  enabled: boolean;
  package: 'sinapsai';
  available: boolean;
}

export async function getSinapsAiBridgeStatus(): Promise<GatewayBridgeStatus> {
  const enabled = process.env.SINAPSAI_ENABLE === 'true';
  try {
    await import('sinapsai');
    return { enabled, package: 'sinapsai', available: true };
  } catch {
    return { enabled, package: 'sinapsai', available: false };
  }
}
