import { diffLines, type Change } from "diff";
import type { PiRpcDiffPayload } from "../../types/piRpcDiff";

export const DEFAULT_DIFF_MAX_RENDERABLE_LINES = 20_000;
export const DEFAULT_DIFF_MAX_RENDERABLE_CHARS = 1_500_000;

export type DiffRowKind = "equal" | "removed" | "added" | "changed" | "meta";

export type DiffRow = {
  kind: DiffRowKind;
  oldLineNumber: number | null;
  newLineNumber: number | null;
  oldText: string;
  newText: string;
};

export function lineCount(value: string): number {
  return value.length === 0 ? 0 : value.split("\n").length;
}

export function displayLines(value: string): string[] {
  const lines = value.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    return lines.slice(0, -1);
  }
  return lines;
}

function changeLines(change: Change): string[] {
  return displayLines(change.value);
}

export function buildDiffRows(original: string, modified: string): DiffRow[] {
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

export function rowsWithContext(rows: DiffRow[], extraLinesSurroundingDiff: number): DiffRow[] {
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

function splitPayloadLines(text: string): string[] {
  if (!text) return [];
  return text.replace(/\n$/, "").split("\n");
}

function lineNumber(start: number | null | undefined, index: number): number | null {
  return typeof start === "number" ? start + index : null;
}

function appendChangedHunkRows(
  rows: DiffRow[],
  oldText: string,
  newText: string,
  oldStartLine: number | null,
  newStartLine: number | null,
): void {
  const changes = diffLines(oldText, newText);
  let oldOffset = 0;
  let newOffset = 0;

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
          oldLineNumber: hasOld ? lineNumber(oldStartLine, oldOffset) : null,
          newLineNumber: hasNew ? lineNumber(newStartLine, newOffset) : null,
          oldText: hasOld ? removedLines[lineIndex] : "",
          newText: hasNew ? addedLines[lineIndex] : "",
        });
        if (hasOld) oldOffset += 1;
        if (hasNew) newOffset += 1;
      }
      index += 1;
      continue;
    }

    if (change.removed) {
      for (const line of lines) {
        rows.push({
          kind: "removed",
          oldLineNumber: lineNumber(oldStartLine, oldOffset),
          newLineNumber: null,
          oldText: line,
          newText: "",
        });
        oldOffset += 1;
      }
      continue;
    }

    if (change.added) {
      for (const line of lines) {
        rows.push({
          kind: "added",
          oldLineNumber: null,
          newLineNumber: lineNumber(newStartLine, newOffset),
          oldText: "",
          newText: line,
        });
        newOffset += 1;
      }
      continue;
    }

    for (const line of lines) {
      rows.push({
        kind: "equal",
        oldLineNumber: lineNumber(oldStartLine, oldOffset),
        newLineNumber: lineNumber(newStartLine, newOffset),
        oldText: line,
        newText: line,
      });
      oldOffset += 1;
      newOffset += 1;
    }
  }
}

export function buildHunkDiffRows(diffPayload: PiRpcDiffPayload): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const [hunkIndex, hunk] of (diffPayload.hunks ?? []).entries()) {
    if (hunkIndex > 0) {
      rows.push({
        kind: "meta",
        oldLineNumber: null,
        newLineNumber: null,
        oldText: "…",
        newText: "…",
      });
    }
    const beforeLabel =
      hunk.beforeStartLine === null
        ? "new file"
        : `-${hunk.beforeStartLine}${
            hunk.beforeEndLine !== hunk.beforeStartLine ? `,${hunk.beforeEndLine}` : ""
          }`;
    const afterLabel =
      hunk.afterStartLine === null
        ? "deleted"
        : `+${hunk.afterStartLine}${
            hunk.afterEndLine !== hunk.afterStartLine ? `,${hunk.afterEndLine}` : ""
          }`;
    rows.push({
      kind: "meta",
      oldLineNumber: null,
      newLineNumber: null,
      oldText: `@@ ${beforeLabel} ${afterLabel} @@`,
      newText: `@@ ${beforeLabel} ${afterLabel} @@`,
    });

    appendChangedHunkRows(
      rows,
      hunk.oldText,
      hunk.newText,
      hunk.beforeStartLine,
      hunk.afterStartLine,
    );
  }
  return rows;
}

export function buildPreviewRows(original: string, modified: string, maxLines: number): DiffRow[] {
  const oldLines = splitPayloadLines(original).slice(0, maxLines / 2);
  const newLines = splitPayloadLines(modified).slice(0, maxLines / 2);
  return [
    {
      kind: "meta",
      oldLineNumber: null,
      newLineNumber: null,
      oldText: "@@ preview @@",
      newText: "@@ preview @@",
    },
    ...oldLines.map((text, index) => ({
      kind: "removed" as const,
      oldLineNumber: index + 1,
      newLineNumber: null,
      oldText: text,
      newText: "",
    })),
    ...newLines.map((text, index) => ({
      kind: "added" as const,
      oldLineNumber: null,
      newLineNumber: index + 1,
      oldText: "",
      newText: text,
    })),
  ];
}
