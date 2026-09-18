/** Bounded display text, not a serialization of arbitrary provider payloads. */
export function sanitizePiDiagnostic(message: string): string {
  let printable = "";
  let escape = false;
  for (const ch of message.slice(0, 8192)) {
    const code = ch.charCodeAt(0);
    if (code === 27) {
      escape = true;
      continue;
    }
    if (escape) {
      if (/[a-z]/i.test(ch)) escape = false;
      continue;
    }
    if ((code >= 32 && code !== 127) || ch === "\n" || ch === "\t") printable += ch;
  }
  const clean = printable.replace(
    /(?:bearer\s|authorization|api[_-]?key|access_token|refresh_token|token["']?\s*[:=]|password["']?\s*[:=]|secret["']?\s*[:=]|sk-|ghp_|github_pat_)[\s\S]*/i,
    "[redacted]",
  );
  return clean.length > 600 ? `${clean.slice(0, 600)}…` : clean;
}

export function assistantOutcome(
  data: unknown,
): { failure: string | null; outcomeKey?: string } | null {
  if (!data || typeof data !== "object") return null;
  const message = data as Record<string, unknown>;
  if (message.role !== "assistant" || typeof message.stopReason !== "string") return null;
  const failure =
    message.stopReason === "error"
      ? sanitizePiDiagnostic(
          typeof message.errorMessage === "string" && message.errorMessage.trim()
            ? message.errorMessage
            : "Pi reported a failure without details",
        )
      : null;
  // Pi timestamps identify attempts; repeated message/turn/agent envelopes share this identity.
  const hasIdentity =
    typeof message.timestamp === "number" ||
    typeof message.id === "string" ||
    typeof message.responseId === "string";
  const outcomeKey = hasIdentity
    ? JSON.stringify([
        message.id,
        message.responseId,
        message.timestamp,
        message.stopReason,
        failure,
      ])
    : undefined;
  return { failure, outcomeKey };
}
