import { isReadEquivalentTool } from "../../../shared/pi";

type StreamingToolKind = "bash" | "write" | "edit" | "read" | "fallback";

interface StreamingEditDraft {
  oldText: string;
  newText: string;
}

interface StreamingToolArgsSummary {
  kind: StreamingToolKind;
  raw: string;
  parsed: Record<string, unknown> | null;
  path: string;
  command: string;
  content: string;
  edits: StreamingEditDraft[];
  preview: string;
}

const STRING_FIELD_ALIASES = {
  path: ["path", "file_path", "filePath"],
  command: ["command"],
  content: ["content", "text"],
  oldText: ["oldText", "old_text", "oldString", "old_string"],
  newText: ["newText", "new_text", "newString", "new_string"],
} as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringFromRecord(
  record: Record<string, unknown> | null,
  aliases: readonly string[],
): string {
  if (!record) return "";
  for (const alias of aliases) {
    const value = record[alias];
    if (typeof value === "string") return value;
  }
  return "";
}

function decodeJsonStringFragment(value: string): string {
  const closed = value.endsWith('"');
  const candidate = closed ? value : `${value}"`;
  try {
    return JSON.parse(candidate) as string;
  } catch {
    return value
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\r/g, "\r")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function extractStringField(raw: string, aliases: readonly string[]): string {
  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = raw.match(new RegExp(`"${escaped}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"?`));
    if (match) return decodeJsonStringFragment(`"${match[1]}${match[0].endsWith('"') ? '"' : ""}`);
  }
  return "";
}

function extractAllStringFields(raw: string, aliases: readonly string[]): string[] {
  const values: string[] = [];
  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`"${escaped}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"?`, "g");
    for (const match of raw.matchAll(regex)) {
      values.push(decodeJsonStringFragment(`"${match[1]}${match[0].endsWith('"') ? '"' : ""}`));
    }
  }
  return values;
}

function parseCompleteArgs(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function editsFromRecord(record: Record<string, unknown> | null): StreamingEditDraft[] {
  if (!record) return [];
  const editsValue = record.edits;
  if (Array.isArray(editsValue)) {
    return editsValue
      .map(asRecord)
      .filter((edit): edit is Record<string, unknown> => Boolean(edit))
      .map((edit) => ({
        oldText: stringFromRecord(edit, STRING_FIELD_ALIASES.oldText),
        newText: stringFromRecord(edit, STRING_FIELD_ALIASES.newText),
      }))
      .filter((edit) => edit.oldText || edit.newText);
  }
  const nestedEdit = asRecord(record.edit);
  if (nestedEdit) {
    const edit = {
      oldText: stringFromRecord(nestedEdit, STRING_FIELD_ALIASES.oldText),
      newText: stringFromRecord(nestedEdit, STRING_FIELD_ALIASES.newText),
    };
    return edit.oldText || edit.newText ? [edit] : [];
  }
  const edit = {
    oldText: stringFromRecord(record, STRING_FIELD_ALIASES.oldText),
    newText: stringFromRecord(record, STRING_FIELD_ALIASES.newText),
  };
  return edit.oldText || edit.newText ? [edit] : [];
}

function editsFromPartial(raw: string): StreamingEditDraft[] {
  const oldTexts = extractAllStringFields(raw, STRING_FIELD_ALIASES.oldText);
  const newTexts = extractAllStringFields(raw, STRING_FIELD_ALIASES.newText);
  const count = Math.max(oldTexts.length, newTexts.length);
  const edits: StreamingEditDraft[] = [];
  for (let index = 0; index < count; index += 1) {
    const edit = { oldText: oldTexts[index] ?? "", newText: newTexts[index] ?? "" };
    if (edit.oldText || edit.newText) edits.push(edit);
  }
  return edits;
}

function inferKind(
  toolName: string,
  command: string,
  path: string,
  content: string,
  edits: StreamingEditDraft[],
): StreamingToolKind {
  if (toolName === "bash" || command) return "bash";
  if (toolName === "write" || (path && content && edits.length === 0)) return "write";
  if (toolName === "edit" || edits.length > 0) return "edit";
  if (isReadEquivalentTool(toolName) || (path && !content)) return "read";
  return "fallback";
}

function buildPreview(raw: string, command: string, content: string, path: string): string {
  if (!raw) return "...";
  if (content) return content;
  if (command) return command;
  if (path) return path;
  return raw;
}

export function parseStreamingToolArgs(
  toolName: string,
  rawArgs: string,
): StreamingToolArgsSummary {
  const raw = rawArgs ?? "";
  const parsed = parseCompleteArgs(raw);
  const path =
    stringFromRecord(parsed, STRING_FIELD_ALIASES.path) ||
    extractStringField(raw, STRING_FIELD_ALIASES.path);
  const command =
    stringFromRecord(parsed, STRING_FIELD_ALIASES.command) ||
    extractStringField(raw, STRING_FIELD_ALIASES.command);
  const content =
    stringFromRecord(parsed, STRING_FIELD_ALIASES.content) ||
    extractStringField(raw, STRING_FIELD_ALIASES.content);
  const edits = parsed ? editsFromRecord(parsed) : editsFromPartial(raw);
  const kind = inferKind(toolName, command, path, content, edits);
  return {
    kind,
    raw,
    parsed,
    path,
    command,
    content,
    edits,
    preview: buildPreview(raw, command, content, path),
  };
}
