import { useCallback } from "react";
import { DiffEditor } from "@monaco-editor/react";
import type { editor } from "monaco-editor";
import type { BridgeDiffPayload } from "../types";
import { buildEditDiffModels } from "../lib/pi";
import { inferLanguage } from "../parsers";
import { useMonacoDiffWheelCapture } from "../hooks/useMonacoWheelCapture";

const DIFF_LINE_HEIGHT = 18;
const DIFF_VERTICAL_CHROME = 36;
const MIN_VIEWPORT_LINES = 5;
const MAX_VIEWPORT_LINES = 20;
const HUNK_CONTEXT_LINES = 4;

function modelLineCount(content: string): number {
  const withoutTrailingBlankLines = content.replace(/\n+$/, "");
  if (!withoutTrailingBlankLines) return 1;
  return withoutTrailingBlankLines.split("\n").length;
}

function hunkLineCount(hunk: NonNullable<BridgeDiffPayload["hunks"]>[number]): number {
  const beforeLines =
    hunk.beforeStartLine !== null && hunk.beforeEndLine !== null
      ? hunk.beforeEndLine - hunk.beforeStartLine + 1
      : 0;
  const afterLines =
    hunk.afterStartLine !== null && hunk.afterEndLine !== null
      ? hunk.afterEndLine - hunk.afterStartLine + 1
      : 0;
  return Math.max(beforeLines, afterLines, 1);
}

function computePiDiffViewerHeight(
  original: string,
  modified: string,
  diffPayload?: BridgeDiffPayload,
): number {
  const visibleLines = diffPayload?.hunks?.length
    ? diffPayload.hunks.reduce((sum, hunk) => sum + hunkLineCount(hunk) + HUNK_CONTEXT_LINES, 0)
    : Math.max(modelLineCount(original), modelLineCount(modified));
  const viewportLines = Math.min(MAX_VIEWPORT_LINES, Math.max(MIN_VIEWPORT_LINES, visibleLines));
  return viewportLines * DIFF_LINE_HEIGHT + DIFF_VERTICAL_CHROME;
}

/**
 * Renders an edit/write tool diff using Monaco's DiffEditor.
 * Prefer full-file before/after payloads when available so Monaco can show
 * real file line numbers and char-level changes; fall back to tool-input snippets.
 */
export function EditDiffViewer({
  input,
  filePath,
  diffPayload,
}: {
  input: unknown;
  filePath: string;
  diffPayload?: BridgeDiffPayload;
}) {
  const attachMonacoCapture = useMonacoDiffWheelCapture();
  const fallbackModels = buildEditDiffModels(input);
  const original = diffPayload?.before ?? fallbackModels.original;
  const modified = diffPayload?.after ?? fallbackModels.modified;
  const firstHunkLine = diffPayload?.hunks?.find(
    (hunk) => hunk.afterStartLine !== null,
  )?.afterStartLine;
  const handleMount = useCallback(
    (diffEditor: editor.IStandaloneDiffEditor) => {
      attachMonacoCapture(diffEditor);
      if (firstHunkLine) {
        diffEditor.getModifiedEditor().revealLineInCenter(firstHunkLine);
      }
    },
    [attachMonacoCapture, firstHunkLine],
  );
  const language = inferLanguage(filePath) || "text";
  // Keep the embedded diff as a bounded viewport; Monaco owns internal scrolling.
  // Full-file payloads size from changed hunks, not total file length, so tiny edits stay compact.
  const editorHeight = computePiDiffViewerHeight(original, modified, diffPayload);
  return (
    <DiffEditor
      height={editorHeight}
      original={original}
      modified={modified}
      language={language}
      theme="vs-dark"
      onMount={handleMount}
      options={{
        readOnly: true,
        minimap: { enabled: false },
        scrollbar: {
          verticalScrollbarSize: 6,
          horizontalScrollbarSize: 6,
          useShadows: false,
          handleMouseWheel: false,
        },
        overviewRulerLanes: 0,
        hideCursorInOverviewRuler: true,
        fontSize: 12,
        automaticLayout: true,
        wordWrap: "on",
        renderSideBySide: false,
        lineNumbers: "on",
        hideUnchangedRegions: diffPayload
          ? { enabled: true, minimumLineCount: 1, contextLineCount: 3 }
          : undefined,
        scrollBeyondLastLine: false,
      }}
    />
  );
}
