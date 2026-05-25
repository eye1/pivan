import type { MouseEvent } from "react";
import ReactDiffViewer, { DiffMethod } from "react-diff-viewer-continued";

const DEFAULT_MAX_RENDERABLE_LINES = 20_000;
const DEFAULT_MAX_RENDERABLE_CHARS = 1_500_000;

const diffStyles = {
  variables: {
    dark: {
      diffViewerBackground: "#101114",
      diffViewerColor: "#d8dbe2",
      addedBackground: "rgba(63, 185, 80, 0.14)",
      addedColor: "#d8dbe2",
      removedBackground: "rgba(248, 81, 73, 0.16)",
      removedColor: "#d8dbe2",
      wordAddedBackground: "rgba(63, 185, 80, 0.34)",
      wordRemovedBackground: "rgba(248, 81, 73, 0.34)",
      addedGutterBackground: "rgba(63, 185, 80, 0.2)",
      removedGutterBackground: "rgba(248, 81, 73, 0.22)",
      gutterBackground: "#101114",
      gutterBackgroundDark: "#101114",
      highlightBackground: "rgba(210, 153, 34, 0.22)",
      codeFoldGutterBackground: "rgba(88, 166, 255, 0.12)",
      codeFoldBackground: "rgba(88, 166, 255, 0.08)",
      emptyLineBackground: "#101114",
    },
  },
  diffContainer: {
    height: "100%",
    background: "#101114",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    fontSize: "13px",
    lineHeight: "1.35",
  },
  content: {
    width: "100%",
  },
  line: {
    verticalAlign: "top",
  },
  gutter: {
    minWidth: "46px",
    color: "#7d8590",
    userSelect: "none",
  },
  marker: {
    width: "18px",
    color: "#7d8590",
  },
  contentText: {
    whiteSpace: "pre",
  },
} as const;

function lineCount(value: string): number {
  return value.length === 0 ? 0 : value.split("\n").length;
}

function parseModifiedLineId(lineId: string): number | null {
  const match = /^R(\d+)$/.exec(lineId);
  if (!match) return null;
  return Number(match[1]);
}

function displayLines(value: string): string[] {
  const lines = value.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    return lines.slice(0, -1);
  }
  return lines;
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
                onClick={
                  !isDeletion && onModifiedLineNumberClick
                    ? (event) => onModifiedLineNumberClick(lineNumber, event)
                    : undefined
                }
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
  maxRenderableLines = DEFAULT_MAX_RENDERABLE_LINES,
  maxRenderableChars = DEFAULT_MAX_RENDERABLE_CHARS,
  onModifiedLineNumberClick,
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

  return (
    <div className={rootClassName} data-testid={testId}>
      <ReactDiffViewer
        oldValue={original}
        newValue={modified}
        splitView={effectiveSplitView}
        useDarkTheme
        showDiffOnly
        hideSummary
        disableWorker
        compareMethod={DiffMethod.WORDS_WITH_SPACE}
        extraLinesSurroundingDiff={extraLinesSurroundingDiff}
        onLineNumberClick={
          onModifiedLineNumberClick
            ? (lineId, event) => {
                const line = parseModifiedLineId(lineId);
                if (line === null) return;
                onModifiedLineNumberClick(line, event);
              }
            : undefined
        }
        styles={diffStyles}
      />
    </div>
  );
}
