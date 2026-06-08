import { useCallback, useEffect, useRef } from "react";
import type { PiRpcDiffPayload } from "../types";
import { buildEditDiffModels } from "../lib/pi";
import {
  buildDiffRows,
  buildHunkDiffRows,
  buildPreviewRows,
  lineCount,
  rowsWithContext,
} from "../lib/diffRows";
import { inferLanguage } from "../parsers";
import { DiffTable } from "./DiffTable";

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
  const previewRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLPreElement | null>(null);
  const autoFollowRef = useRef(autoFollow);
  const previousTextLengthRef = useRef(text.length);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const pendingFrameRef = useRef<number | null>(null);

  useEffect(() => {
    autoFollowRef.current = autoFollow;
  }, [autoFollow]);

  useEffect(() => {
    if (text.length < previousTextLengthRef.current) {
      autoFollowRef.current = autoFollow;
    }
    previousTextLengthRef.current = text.length;
  }, [autoFollow, text.length]);

  const scrollToBottom = useCallback(() => {
    const el = previewRef.current;
    if (!el) return;
    const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
    programmaticScrollRef.current = true;
    el.scrollTop = maxScrollTop;
    lastScrollTopRef.current = el.scrollTop;
    window.requestAnimationFrame(() => {
      programmaticScrollRef.current = false;
    });
  }, []);

  const scheduleFollow = useCallback(() => {
    if (!autoFollowRef.current || pendingFrameRef.current !== null) return;
    pendingFrameRef.current = window.requestAnimationFrame(() => {
      pendingFrameRef.current = null;
      if (autoFollowRef.current) scrollToBottom();
    });
  }, [scrollToBottom]);

  useEffect(() => {
    if (autoFollow) scheduleFollow();
  }, [autoFollow, text, truncated, scheduleFollow]);

  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      scheduleFollow();
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [scheduleFollow]);

  useEffect(() => {
    return () => {
      if (pendingFrameRef.current !== null) window.cancelAnimationFrame(pendingFrameRef.current);
    };
  }, []);

  const handleScroll = useCallback(() => {
    const el = previewRef.current;
    if (!el) return;
    const previousTop = lastScrollTopRef.current;
    const currentTop = el.scrollTop;
    lastScrollTopRef.current = currentTop;
    if (programmaticScrollRef.current) return;

    const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight;
    const scrolledUp = currentTop < previousTop - 1;
    if (scrolledUp) {
      autoFollowRef.current = false;
      return;
    }
    if (distanceFromBottom <= 4) {
      autoFollowRef.current = autoFollow;
    }
  }, [autoFollow]);

  return (
    <div
      className="pi-code-preview"
      data-testid="pi-code-preview"
      data-language={language}
      ref={previewRef}
      onScroll={handleScroll}
    >
      <pre className="pi-code-preview-pre" ref={contentRef}>
        {text}
      </pre>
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
  const canBuildFullDiff =
    Boolean(diffPayload) &&
    lineCount(original) + lineCount(modified) <= MAX_DIFF_LINES &&
    original.length + modified.length <= MAX_PREVIEW_CHARS;
  const fullRows = diffPayload?.hunks?.length
    ? rowsWithContext(buildHunkDiffRows(diffPayload), 3)
    : canBuildFullDiff
      ? rowsWithContext(buildDiffRows(original, modified), 3)
      : buildPreviewRows(original, modified, MAX_DIFF_LINES);
  const rows = fullRows.slice(0, MAX_DIFF_LINES);
  const truncated = fullRows.length > rows.length;

  if (rows.length === 0) {
    return <PiCodePreview content={modified || original} filePath={filePath} />;
  }

  return (
    <div className="pi-static-diff" data-testid="pi-static-diff" data-language={language}>
      <DiffTable rows={rows} mode="compact" />
      {truncated && (
        <div className="pi-static-diff-truncated">
          Diff preview truncated at {MAX_DIFF_LINES} lines.
        </div>
      )}
    </div>
  );
}
