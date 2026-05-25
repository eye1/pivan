import type { PiRpcDiffPayload } from "../types";
import { buildEditDiffModels } from "../lib/pi";
import { inferLanguage } from "../parsers";

const MAX_PREVIEW_CHARS = 24_000;
const MAX_DIFF_LINES = 160;

type DiffLineKind = "old" | "new" | "meta";

type DiffLine = {
  kind: DiffLineKind;
  lineNo: number | null;
  text: string;
};

function splitLines(text: string): string[] {
  if (!text) return [];
  return text.replace(/\n$/, "").split("\n");
}

function truncateContent(
  content: string,
  maxChars = MAX_PREVIEW_CHARS,
): { text: string; truncated: boolean } {
  if (content.length <= maxChars) return { text: content, truncated: false };
  return { text: content.slice(0, maxChars), truncated: true };
}

function lineNumber(start: number | null | undefined, index: number): number | null {
  return typeof start === "number" ? start + index : null;
}

function buildHunkLines(diffPayload: PiRpcDiffPayload): DiffLine[] {
  const lines: DiffLine[] = [];
  for (const [hunkIndex, hunk] of (diffPayload.hunks ?? []).entries()) {
    if (hunkIndex > 0) {
      lines.push({ kind: "meta", lineNo: null, text: "…" });
    }
    const oldLines = splitLines(hunk.oldText);
    const newLines = splitLines(hunk.newText);
    const beforeLabel =
      hunk.beforeStartLine === null
        ? "new file"
        : `-${hunk.beforeStartLine}${hunk.beforeEndLine !== hunk.beforeStartLine ? `,${hunk.beforeEndLine}` : ""}`;
    const afterLabel =
      hunk.afterStartLine === null
        ? "deleted"
        : `+${hunk.afterStartLine}${hunk.afterEndLine !== hunk.afterStartLine ? `,${hunk.afterEndLine}` : ""}`;
    lines.push({ kind: "meta", lineNo: null, text: `@@ ${beforeLabel} ${afterLabel} @@` });
    oldLines.forEach((text, index) => {
      lines.push({ kind: "old", lineNo: lineNumber(hunk.beforeStartLine, index), text });
    });
    newLines.forEach((text, index) => {
      lines.push({ kind: "new", lineNo: lineNumber(hunk.afterStartLine, index), text });
    });
  }
  return lines;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(record: Record<string, unknown>, ...names: string[]): string {
  for (const name of names) {
    const value = record[name];
    if (typeof value === "string") return value;
  }
  return "";
}

function buildInputDiffModels(input: unknown): { original: string; modified: string } {
  const built = buildEditDiffModels(input);
  if (built.original || built.modified) return built;

  const record = asRecord(input);
  if (!record) return built;
  const nested = asRecord(record.edit);
  const source = nested ?? record;
  return {
    original: stringField(source, "oldText", "old_text", "oldString", "old_string"),
    modified: stringField(source, "newText", "new_text", "newString", "new_string"),
  };
}

function buildFallbackLines(original: string, modified: string): DiffLine[] {
  const oldLines = splitLines(original).slice(0, MAX_DIFF_LINES / 2);
  const newLines = splitLines(modified).slice(0, MAX_DIFF_LINES / 2);
  return [
    { kind: "meta", lineNo: null, text: "@@ preview @@" },
    ...oldLines.map((text, index) => ({ kind: "old" as const, lineNo: index + 1, text })),
    ...newLines.map((text, index) => ({ kind: "new" as const, lineNo: index + 1, text })),
  ];
}

export function PiCodePreview({
  content,
  filePath,
  maxChars = MAX_PREVIEW_CHARS,
}: {
  content: string;
  filePath?: string;
  maxChars?: number;
}) {
  const { text, truncated } = truncateContent(content, maxChars);
  const language = filePath ? inferLanguage(filePath) : "text";
  return (
    <div className="pi-code-preview" data-testid="pi-code-preview" data-language={language}>
      <pre className="pi-code-preview-pre">{text}</pre>
      {truncated && (
        <div className="pi-code-preview-truncated">
          Preview truncated at {maxChars.toLocaleString()} characters.
        </div>
      )}
    </div>
  );
}

/**
 * Lightweight static diff for Pi activity history and streaming previews.
 *
 * Avoids mounting Monaco for every activity entry. It intentionally renders only
 * changed hunks/snippets instead of full-file editor models.
 */
export function PiStaticDiffViewer({
  input,
  filePath,
  diffPayload,
}: {
  input: unknown;
  filePath: string;
  diffPayload?: PiRpcDiffPayload;
}) {
  const fallbackModels = buildInputDiffModels(input);
  const original = diffPayload?.before ?? fallbackModels.original;
  const modified = diffPayload?.after ?? fallbackModels.modified;
  const language = inferLanguage(filePath) || "text";
  const fullLines = diffPayload?.hunks?.length
    ? buildHunkLines(diffPayload)
    : buildFallbackLines(original, modified);
  const lines = fullLines.slice(0, MAX_DIFF_LINES);
  const truncated = fullLines.length > lines.length;

  if (lines.length === 0) {
    return <PiCodePreview content={modified || original} filePath={filePath} />;
  }

  return (
    <div className="pi-static-diff" data-testid="pi-static-diff" data-language={language}>
      {lines.map((line, index) => (
        <div
          key={`${line.kind}-${line.lineNo ?? "meta"}-${index}`}
          className={`pi-static-diff-line ${line.kind}`}
        >
          <span className="pi-static-diff-gutter">{line.lineNo ?? ""}</span>
          <span className="pi-static-diff-marker">
            {line.kind === "old" ? "-" : line.kind === "new" ? "+" : ""}
          </span>
          <span className="pi-static-diff-text">{line.text || " "}</span>
        </div>
      ))}
      {truncated && (
        <div className="pi-static-diff-truncated">
          Diff preview truncated at {MAX_DIFF_LINES} lines.
        </div>
      )}
    </div>
  );
}
