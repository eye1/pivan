import type { DevBridgeResult } from "../services/devBridgeEvents";

export function fail(message: string, extra: Record<string, unknown> = {}): DevBridgeResult {
  console.warn(`[dev-bridge] ${message}`, extra);
  return { ok: false, error: message, ...extra };
}
