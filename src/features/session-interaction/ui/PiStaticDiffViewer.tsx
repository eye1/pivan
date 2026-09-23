import { useToolPreviewFollow } from "../hooks/useToolPreviewFollow";
import type { PiRpcDiffPayload } from "../../../types/piRpcDiff";
import { buildEditDiffModels } from "../../../shared/pi";
import {
  buildHunkDiffRows,
  buildPreviewRows,
  type DiffRow,
} from "../../../shared/rendering/diffRows";
import { inferLanguage } from "../../../parsers/path-helpers";
import { DiffTable } from "../../../shared/ui/DiffTable";

const MAX_PREVIEW_CHARS = 24_000;
const MAX_DIFF_LINES = 160;

function truncateContent(
  content: string,
  maxChars = MAX_PREVIEW_CHARS,
): { text: string; truncated: boolean } {
  if (content.length <= maxChars) return { text: content, truncated: false };
  return { text: content.slice(0, maxChars), truncated: true };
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

export function PiCodePreview({
  content,
  filePath,
  maxChars = MAX_PREVIEW_CHARS,
  autoFollow = false,
}: {
  content: string;
  filePath?: string;
  maxChars?: number;
  autoFollow?: boolean;
}) {
  const { text, truncated } = truncateContent(content, maxChars);
  const language = filePath ? inferLanguage(filePath) : "text";
  const { previewRef, contentRef, handleScroll } = useToolPreviewFollow(autoFollow, text);

  return (
    <div
      className="pi-code-preview"
      data-testid="pi-code-preview"
      data-language={language}
      ref={previewRef}
      onScroll={handleScroll}
    >
      <div ref={contentRef}>
        <pre className="pi-code-preview-pre">{text}</pre>
        {truncated && (
          <div className="pi-code-preview-truncated">
            Preview truncated at {maxChars.toLocaleString()} characters.
          </div>
        )}
      </div>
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
  autoFollow = false,
}: {
  input: unknown;
  filePath: string;
  diffPayload?: PiRpcDiffPayload;
  autoFollow?: boolean;
}) {
  const fallbackModels = buildInputDiffModels(input);
  const original = diffPayload?.before ?? fallbackModels.original;
  const modified = diffPayload?.after ?? fallbackModels.modified;
  const language = inferLanguage(filePath) || "text";
  const fullRows = diffPayload?.hunks?.length
    ? buildHunkDiffRows(diffPayload)
    : buildPreviewRows(original, modified, MAX_DIFF_LINES);
  const rows = fullRows.slice(0, MAX_DIFF_LINES);
  const truncated = fullRows.length > rows.length;

  if (rows.length === 0) {
    return (
      <PiCodePreview content={modified || original} filePath={filePath} autoFollow={autoFollow} />
    );
  }

  return (
    <DiffPreview rows={rows} language={language} truncated={truncated} autoFollow={autoFollow} />
  );
}

function DiffPreview({
  rows,
  language,
  truncated,
  autoFollow,
}: {
  rows: DiffRow[];
  language: string;
  truncated: boolean;
  autoFollow: boolean;
}) {
  const { previewRef, contentRef, handleScroll } = useToolPreviewFollow(
    autoFollow,
    JSON.stringify(rows),
  );
  return (
    <div
      className="pi-static-diff"
      data-testid="pi-static-diff"
      data-language={language}
      ref={previewRef}
      onScroll={handleScroll}
    >
      <div ref={contentRef}>
        <DiffTable rows={rows} mode="compact" />
        {truncated && (
          <div className="pi-static-diff-truncated">
            Diff preview truncated at {MAX_DIFF_LINES} lines.
          </div>
        )}
      </div>
    </div>
  );
}
