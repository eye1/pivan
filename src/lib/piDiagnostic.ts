const credentialFields = [
  "authorization",
  "api_key",
  "api-key",
  "apikey",
  "access_token",
  "refresh_token",
  "token",
  "password",
  "secret",
];
const credentialPrefixes = ["sk-", "ghp_", "github_pat_"];
const isNameChar = (ch: string) => /[\p{L}\p{N}_-]/u.test(ch);
const isHorizontalSpace = (ch: string) => ch === " " || ch === "\t";
const isValueEnd = (ch: string) => /[\s,;{}()[\]"']/.test(ch);

/** Quoted values support backslash escapes; an unclosed quote is uncertain to LF/end. */
function maskValue(text: string, start: number, header: boolean): [number, string] {
  if (
    text.startsWith("[redacted]", start) &&
    (start + 10 === text.length || isValueEnd(text[start + 10]))
  )
    return [start + 10, "[redacted]"];
  // Non-string structured values are uncertain; never expose their inner fragments.
  if (["[", "(", "{"].includes(text[start])) {
    const newline = text.indexOf("\n", start);
    return [newline < 0 ? text.length : newline, "[redacted]"];
  }
  const quote = text[start];
  if (quote === '"' || quote === "'") {
    let end = start + 1;
    while (end < text.length && text[end] !== "\n") {
      if (text[end] === quote) {
        return [end + 1, end === start + 1 ? quote + quote : `${quote}[redacted]${quote}`];
      }
      if (text[end] === "\\" && end + 1 < text.length && text[end + 1] !== "\n") end++;
      end++;
    }
    return [end, `${quote}[redacted]`];
  }
  let end = start;
  while (end < text.length && !(header ? /[\n,;{}]/.test(text[end]) : isValueEnd(text[end]))) end++;
  return [end, end > start ? "[redacted]" : ""];
}

/** Local bounded scanner: complete lexical markers, never substring-to-suffix deletion. */
function redactCredentialValues(text: string): string {
  // ASCII folding keeps offsets stable even for Unicode case expansions.
  const lower = text.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
  let result = "";
  for (let index = 0; index < text.length; ) {
    if (index === 0 || !isNameChar(text[index - 1])) {
      let valueStart = index;
      let header = false;
      const field = credentialFields.find(
        (name) => lower.startsWith(name, index) && !isNameChar(text[index + name.length] ?? ""),
      );
      if (field) {
        let cursor = index + field.length;
        if (text[cursor] === '"' || text[cursor] === "'") cursor++;
        while (isHorizontalSpace(text[cursor])) cursor++;
        if (text[cursor] === ":" || text[cursor] === "=") {
          cursor++;
          while (isHorizontalSpace(text[cursor])) cursor++;
          valueStart = cursor;
          header = field === "authorization";
          if (header && lower.startsWith("bearer", cursor) && isHorizontalSpace(text[cursor + 6])) {
            cursor += 6;
            while (isHorizontalSpace(text[cursor])) cursor++;
            valueStart = cursor;
            header = false;
          }
        }
      }
      if (
        valueStart === index &&
        lower.startsWith("bearer", index) &&
        isHorizontalSpace(text[index + 6])
      ) {
        valueStart = index + 6;
        while (isHorizontalSpace(text[valueStart])) valueStart++;
      }
      if (valueStart !== index) {
        const [end, masked] = maskValue(text, valueStart, header);
        if (end > valueStart) {
          result += text.slice(index, valueStart) + masked;
          index = end;
          continue;
        }
      } else if (
        credentialPrefixes.some(
          (prefix) =>
            lower.startsWith(prefix, index) && isNameChar(text[index + prefix.length] ?? ""),
        )
      ) {
        const [end] = maskValue(text, index, false);
        result += "[redacted]";
        index = end;
        continue;
      }
    }
    result += text[index++];
  }
  return result;
}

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
  const clean = redactCredentialValues(printable);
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
