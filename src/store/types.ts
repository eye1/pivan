/** Per-slice digest: snapshot of key slice state after an action. */
export interface SliceLogDigest {
  (state: unknown): Record<string, unknown>;
}

/** Per-action payload serialization: redact bulky content (e.g. file bodies). */
export interface ActionPayloadSerializer {
  (action: { type: string; payload?: unknown }): Record<string, unknown>;
}
