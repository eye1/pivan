import type { MouseEvent } from "react";
import { DiffTable } from "./DiffTable";
import {
  buildDiffRows,
  buildHunkDiffRows,
  DEFAULT_DIFF_MAX_RENDERABLE_CHARS,
  DEFAULT_DIFF_MAX_RENDERABLE_LINES,
  displayLines,
  lineCount,
  rowsWithContext,
} from "../lib/diffRows";
import type { PiRpcDiffPayload } from "../types";

function clickableNewLineProps(
  lineNumber: number | null,
  onModifiedLineNumberClick?: (line: number, event: MouseEvent<HTMLTableCellElement>) => void,
) {
  if (lineNumber === null || !onModifiedLineNumberClick) return {};
  return {
    onClick: (event: MouseEvent<HTMLTableCellElement>) =>
      onModifiedLineNumberClick(lineNumber, event),
  };
}

function EmptySideDiff({
  original,
  modified,
  onModifiedLineNumberClick,
}: {
  original: string;
  modified: string;
  onModifiedLineNumberClick?: (line: number, event: MouseEvent<HTMLTableCellElement>) => void;
}) {
  const isDeletion = original.length > 0 && modified.length === 0;
  const value = isDeletion ? original : modified;
  const lines = displayLines(value);

  return (
    <table className="read-only-diff-empty-side" data-testid="read-only-diff-empty-side">
      <tbody>
        {lines.map((line, index) => {
          const lineNumber = index + 1;
          return (
            <tr
              key={lineNumber}
              className={isDeletion ? "read-only-diff-line removed" : "read-only-diff-line added"}
            >
              <td className="read-only-diff-gutter">{isDeletion ? lineNumber : ""}</td>
              <td
                className="read-only-diff-gutter"
                {...clickableNewLineProps(
                  isDeletion ? null : lineNumber,
                  onModifiedLineNumberClick,
                )}
              >
                {isDeletion ? "" : lineNumber}
              </td>
              <td className="read-only-diff-marker">{isDeletion ? "−" : "+"}</td>
              <td className="read-only-diff-text">
                <pre>{line}</pre>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ReadOnlyDiffViewer({
  original,
  modified,
  splitView = true,
  extraLinesSurroundingDiff = 3,
  className,
  testId = "read-only-diff-viewer",
  maxRenderableLines = DEFAULT_DIFF_MAX_RENDERABLE_LINES,
  maxRenderableChars = DEFAULT_DIFF_MAX_RENDERABLE_CHARS,
  onModifiedLineNumberClick,
  hunkDiffPayload,
}: {
  original: string;
  modified: string;
  splitView?: boolean;
  extraLinesSurroundingDiff?: number;
  className?: string;
  testId?: string;
  maxRenderableLines?: number;
  maxRenderableChars?: number;
  onModifiedLineNumberClick?: (line: number, event: MouseEvent<HTMLTableCellElement>) => void;
  hunkDiffPayload?: PiRpcDiffPayload;
}) {
  const totalLines = lineCount(original) + lineCount(modified);
  const totalChars = original.length + modified.length;
  const tooLarge = totalLines > maxRenderableLines || totalChars > maxRenderableChars;
  const hasEmptySide = original.length === 0 || modified.length === 0;
  const effectiveSplitView = splitView && !hasEmptySide;
  const rootClassName = [
    "read-only-diff-viewer",
    effectiveSplitView ? "read-only-diff-viewer--split" : "read-only-diff-viewer--unified",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  if (tooLarge) {
    return (
      <div className={rootClassName} data-testid={testId}>
        <div className="read-only-diff-too-large" role="note">
          <div className="read-only-diff-too-large-title">Diff too large for inline preview</div>
          <div className="muted-note">
            {totalLines.toLocaleString()} lines / {totalChars.toLocaleString()} characters exceeds
            the read-only diff safety limit. Open the file directly or narrow the diff before
            previewing it here.
          </div>
        </div>
      </div>
    );
  }

  if (hunkDiffPayload?.hunks?.length) {
    const rows = rowsWithContext(buildHunkDiffRows(hunkDiffPayload), extraLinesSurroundingDiff);
    return (
      <div className={rootClassName} data-testid={testId}>
        <DiffTable
          rows={rows}
          mode={effectiveSplitView ? "split" : "unified"}
          onModifiedLineNumberClick={onModifiedLineNumberClick}
        />
      </div>
    );
  }

  if (hasEmptySide) {
    return (
      <div className={rootClassName} data-testid={testId}>
        <EmptySideDiff
          original={original}
          modified={modified}
          onModifiedLineNumberClick={onModifiedLineNumberClick}
        />
      </div>
    );
  }

  const rows = rowsWithContext(buildDiffRows(original, modified), extraLinesSurroundingDiff);

  return (
    <div className={rootClassName} data-testid={testId}>
      <DiffTable
        rows={rows}
        mode={effectiveSplitView ? "split" : "unified"}
        onModifiedLineNumberClick={onModifiedLineNumberClick}
      />
    </div>
  );
}
