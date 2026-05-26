import type { MouseEvent } from "react";
import { diffLines, type Change } from "diff";

const DEFAULT_MAX_RENDERABLE_LINES = 20_000;
const DEFAULT_MAX_RENDERABLE_CHARS = 1_500_000;

type DiffRowKind = "equal" | "removed" | "added" | "changed";

type DiffRow = {
  kind: DiffRowKind;
  oldLineNumber: number | null;
  newLineNumber: number | null;
  oldText: string;
  newText: string;
};

function lineCount(value: string): number {
  return value.length === 0 ? 0 : value.split("\n").length;
}

function displayLines(value: string): string[] {
  const lines = value.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    return lines.slice(0, -1);
  }
  return lines;
}

function changeLines(change: Change): string[] {
  return displayLines(change.value);
}

function buildDiffRows(original: string, modified: string): DiffRow[] {
  const changes = diffLines(original, modified);
  const rows: DiffRow[] = [];
  let oldLineNumber = 1;
  let newLineNumber = 1;

  for (let index = 0; index < changes.length; index += 1) {
    const change = changes[index];
    const lines = changeLines(change);

    if (change.removed && changes[index + 1]?.added) {
      const addedChange = changes[index + 1];
      const removedLines = lines;
      const addedLines = changeLines(addedChange);
      const maxLines = Math.max(removedLines.length, addedLines.length);
      for (let lineIndex = 0; lineIndex < maxLines; lineIndex += 1) {
        const hasOld = lineIndex < removedLines.length;
        const hasNew = lineIndex < addedLines.length;
        rows.push({
          kind: hasOld && hasNew ? "changed" : hasOld ? "removed" : "added",
          oldLineNumber: hasOld ? oldLineNumber : null,
          newLineNumber: hasNew ? newLineNumber : null,
          oldText: hasOld ? removedLines[lineIndex] : "",
          newText: hasNew ? addedLines[lineIndex] : "",
        });
        if (hasOld) oldLineNumber += 1;
        if (hasNew) newLineNumber += 1;
      }
      index += 1;
      continue;
    }

    if (change.removed) {
      lines.forEach((line) => {
        rows.push({
          kind: "removed",
          oldLineNumber,
          newLineNumber: null,
          oldText: line,
          newText: "",
        });
        oldLineNumber += 1;
      });
      continue;
    }

    if (change.added) {
      lines.forEach((line) => {
        rows.push({
          kind: "added",
          oldLineNumber: null,
          newLineNumber,
          oldText: "",
          newText: line,
        });
        newLineNumber += 1;
      });
      continue;
    }

    lines.forEach((line) => {
      rows.push({
        kind: "equal",
        oldLineNumber,
        newLineNumber,
        oldText: line,
        newText: line,
      });
      oldLineNumber += 1;
      newLineNumber += 1;
    });
  }

  return rows;
}

function rowIsChanged(row: DiffRow): boolean {
  return row.kind !== "equal";
}

function rowsWithContext(rows: DiffRow[], extraLinesSurroundingDiff: number): DiffRow[] {
  if (rows.length === 0 || rows.every((row) => !rowIsChanged(row))) return rows;
  const keep = new Set<number>();
  rows.forEach((row, index) => {
    if (!rowIsChanged(row)) return;
    const start = Math.max(0, index - extraLinesSurroundingDiff);
    const end = Math.min(rows.length - 1, index + extraLinesSurroundingDiff);
    for (let keepIndex = start; keepIndex <= end; keepIndex += 1) keep.add(keepIndex);
  });

  const result: DiffRow[] = [];
  let previousKept = -1;
  Array.from(keep)
    .sort((left, right) => left - right)
    .forEach((index) => {
      if (previousKept >= 0 && index > previousKept + 1) {
        result.push({
          kind: "equal",
          oldLineNumber: null,
          newLineNumber: null,
          oldText: "…",
          newText: "…",
        });
      }
      result.push(rows[index]);
      previousKept = index;
    });
  return result;
}

function lineClass(kind: DiffRowKind): string {
  return `read-only-diff-line ${kind}`;
}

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

function SplitDiff({
  rows,
  onModifiedLineNumberClick,
}: {
  rows: DiffRow[];
  onModifiedLineNumberClick?: (line: number, event: MouseEvent<HTMLTableCellElement>) => void;
}) {
  return (
    <table className="read-only-diff-static read-only-diff-static--split">
      <tbody>
        {rows.map((row, index) => {
          const oldChanged = row.kind === "removed" || row.kind === "changed";
          const newChanged = row.kind === "added" || row.kind === "changed";
          return (
            <tr key={index} className={lineClass(row.kind)}>
              <td
                className={`read-only-diff-gutter read-only-diff-old-side${oldChanged ? " changed" : ""}`}
              >
                {row.oldLineNumber ?? ""}
              </td>
              <td
                className={`read-only-diff-marker read-only-diff-old-side${oldChanged ? " changed" : ""}`}
              >
                {oldChanged ? "−" : ""}
              </td>
              <td
                className={`read-only-diff-text read-only-diff-text-old read-only-diff-old-side${oldChanged ? " changed" : ""}`}
              >
                <pre>{row.oldText}</pre>
              </td>
              <td
                className={`read-only-diff-gutter read-only-diff-new-side${newChanged ? " changed" : ""}`}
                {...clickableNewLineProps(row.newLineNumber, onModifiedLineNumberClick)}
              >
                {row.newLineNumber ?? ""}
              </td>
              <td
                className={`read-only-diff-marker read-only-diff-new-side${newChanged ? " changed" : ""}`}
              >
                {newChanged ? "+" : ""}
              </td>
              <td
                className={`read-only-diff-text read-only-diff-text-new read-only-diff-new-side${newChanged ? " changed" : ""}`}
              >
                <pre>{row.newText}</pre>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function UnifiedDiff({
  rows,
  onModifiedLineNumberClick,
}: {
  rows: DiffRow[];
  onModifiedLineNumberClick?: (line: number, event: MouseEvent<HTMLTableCellElement>) => void;
}) {
  const unifiedRows = rows.flatMap((row): DiffRow[] => {
    if (row.kind !== "changed") return [row];
    return [
      { ...row, kind: "removed", newLineNumber: null, newText: "" },
      { ...row, kind: "added", oldLineNumber: null, oldText: "" },
    ];
  });

  return (
    <table className="read-only-diff-static read-only-diff-static--unified">
      <tbody>
        {unifiedRows.map((row, index) => {
          const text = row.kind === "removed" ? row.oldText : row.newText;
          const marker =
            row.oldLineNumber === null && row.newLineNumber === null
              ? ""
              : row.kind === "removed"
                ? "−"
                : row.kind === "added"
                  ? "+"
                  : " ";
          return (
            <tr key={index} className={lineClass(row.kind)}>
              <td className="read-only-diff-gutter">{row.oldLineNumber ?? ""}</td>
              <td
                className="read-only-diff-gutter"
                {...clickableNewLineProps(row.newLineNumber, onModifiedLineNumberClick)}
              >
                {row.newLineNumber ?? ""}
              </td>
              <td className="read-only-diff-marker">{marker}</td>
              <td className="read-only-diff-text">
                <pre>{text}</pre>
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

  const rows = rowsWithContext(buildDiffRows(original, modified), extraLinesSurroundingDiff);

  return (
    <div className={rootClassName} data-testid={testId}>
      {effectiveSplitView ? (
        <SplitDiff rows={rows} onModifiedLineNumberClick={onModifiedLineNumberClick} />
      ) : (
        <UnifiedDiff rows={rows} onModifiedLineNumberClick={onModifiedLineNumberClick} />
      )}
    </div>
  );
}
