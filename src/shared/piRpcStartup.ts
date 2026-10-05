/** Native admission/preparation rejection, not a timeout or provider diagnostic. */
export class PiRpcPreSpawnRejection extends Error {
  constructor(
    readonly sessionId: string,
    message: string,
  ) {
    super(message);
    this.name = "PiRpcPreSpawnRejection";
  }
}

/** Decode only the exact native envelope bound to this invocation's RPC identity. */
export function decodePiRpcPreSpawnRejection(
  error: unknown,
  sessionId: string,
): PiRpcPreSpawnRejection | null {
  const prefix = "PIVAN_PRESPAWN_REJECTED:";
  if (typeof error !== "string" || !error.startsWith(prefix)) return null;
  try {
    const value: unknown = JSON.parse(error.slice(prefix.length));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (
      Object.keys(record).sort().join(",") !== "message,schemaVersion,sessionId" ||
      record.schemaVersion !== 1 ||
      record.sessionId !== sessionId ||
      typeof record.message !== "string"
    )
      return null;
    return new PiRpcPreSpawnRejection(sessionId, record.message);
  } catch {
    return null;
  }
}
