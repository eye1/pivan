import type { MouseEvent, ReactNode } from "react";
import { diffWordsWithSpace } from "diff";
import type { DiffRow, DiffRowKind } from "../lib/diffRows";

type ModifiedLineClick = (line: number, event: MouseEvent<HTMLTableCellElement>) => void;

function lineClass(kind: DiffRowKind): string {
  return `read-only-diff-line ${kind}`;
}

function clickableNewLineProps(
  lineNumber: number | null,
  onModifiedLineNumberClick?: ModifiedLineClick,
) {
  if (lineNumber === null || !onModifiedLineNumberClick) return {};
  return {
    onClick: (event: MouseEvent<HTMLTableCellElement>) =>
      onModifiedLineNumberClick(lineNumber, event),
  };
}

type RenderRow = DiffRow & { inlineSide?: "old" | "new" };

function inlineDiffNodes(oldText: string, newText: string, side: "old" | "new"): ReactNode[] {
  return diffWordsWithSpace(oldText, newText).flatMap((part, index) => {
    if (part.added && side === "old") return [];
    if (part.removed && side === "new") return [];
    const changed = (side === "old" && part.removed) || (side === "new" && part.added);
    return [
      changed ? (
        <span key={index} className={`read-only-diff-inline ${side}`}>
          {part.value}
        </span>
      ) : (
        part.value
      ),
    ];
  });
}

function renderText(row: RenderRow, side: "old" | "new"): ReactNode {
  if (row.kind === "changed" || row.inlineSide) {
    return inlineDiffNodes(row.oldText, row.newText, row.inlineSide ?? side);
  }
  return side === "old" ? row.oldText : row.newText;
}

function unifiedRows(rows: DiffRow[]): RenderRow[] {
  return rows.flatMap((row): RenderRow[] => {
    if (row.kind !== "changed") return [row];
    return [
      { ...row, kind: "removed", inlineSide: "old", newLineNumber: null },
      { ...row, kind: "added", inlineSide: "new", oldLineNumber: null },
    ];
  });
}

function SplitSideTable({
  rows,
  side,
  onModifiedLineNumberClick,
}: {
  rows: DiffRow[];
  side: "old" | "new";
  onModifiedLineNumberClick?: ModifiedLineClick;
}) {
  return (
    <table
      className={`read-only-diff-static read-only-diff-static--split-side read-only-diff-static--${side}`}
    >
      <tbody>
        {rows.map((row, index) => {
          const changed =
            side === "old"
              ? row.kind === "removed" || row.kind === "changed"
              : row.kind === "added" || row.kind === "changed";
          const marker = changed ? (side === "old" ? "−" : "+") : "";
          const lineNumber = side === "old" ? row.oldLineNumber : row.newLineNumber;
          return (
            <tr key={index} className={lineClass(row.kind)}>
              <td
                className={`read-only-diff-gutter read-only-diff-${side}-side${changed ? " changed" : ""}`}
                {...(side === "new"
                  ? clickableNewLineProps(row.newLineNumber, onModifiedLineNumberClick)
                  : {})}
              >
                {lineNumber ?? ""}
              </td>
              <td
                className={`read-only-diff-marker read-only-diff-${side}-side${changed ? " changed" : ""}`}
              >
                {marker}
              </td>
              <td
                className={`read-only-diff-text read-only-diff-text-${side} read-only-diff-${side}-side${changed ? " changed" : ""}`}
              >
                <pre>{renderText(row, side)}</pre>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function DiffTable({
  rows,
  mode,
  onModifiedLineNumberClick,
}: {
  rows: DiffRow[];
  mode: "split" | "unified" | "compact";
  onModifiedLineNumberClick?: ModifiedLineClick;
}) {
  if (mode === "split") {
    return (
      <div className="read-only-diff-split-grid">
        <div className="read-only-diff-side-scroll read-only-diff-side-scroll-old">
          <SplitSideTable rows={rows} side="old" />
        </div>
        <div className="read-only-diff-side-scroll read-only-diff-side-scroll-new">
          <SplitSideTable
            rows={rows}
            side="new"
            onModifiedLineNumberClick={onModifiedLineNumberClick}
          />
        </div>
      </div>
    );
  }

  if (mode === "compact") {
    return (
      <>
        {unifiedRows(rows).map((row, index) => {
          const text = row.kind === "removed" ? renderText(row, "old") : renderText(row, "new");
          const lineNo = row.kind === "removed" ? row.oldLineNumber : row.newLineNumber;
          const compactKind =
            row.kind === "removed" ? "old" : row.kind === "added" ? "new" : "meta";
          return (
            <div
              key={`${compactKind}-${lineNo ?? "meta"}-${index}`}
              className={`pi-static-diff-line ${compactKind}`}
            >
              <span className="pi-static-diff-gutter">{lineNo ?? ""}</span>
              <span className="pi-static-diff-marker">
                {compactKind === "old" ? "-" : compactKind === "new" ? "+" : ""}
              </span>
              <span className="pi-static-diff-text">{text || " "}</span>
            </div>
          );
        })}
      </>
    );
  }

  return (
    <table className="read-only-diff-static read-only-diff-static--unified">
      <tbody>
        {unifiedRows(rows).map((row, index) => {
          const text = row.kind === "removed" ? renderText(row, "old") : renderText(row, "new");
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
