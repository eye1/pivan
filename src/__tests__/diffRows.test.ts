import { describe, expect, it } from "vitest";
import {
  buildDiffRows,
  buildHunkDiffRows,
  buildPreviewRows,
  rowsWithContext,
} from "../lib/diffRows";

describe("diff row builders", () => {
  it("builds full before/after rows with changed lines", () => {
    const rows = buildDiffRows("same\nold\n", "same\nnew\n");

    expect(rows.map((row) => row.kind)).toEqual(["equal", "changed"]);
    expect(rows[1]).toMatchObject({
      oldLineNumber: 2,
      newLineNumber: 2,
      oldText: "old",
      newText: "new",
    });
  });

  it("trims unchanged context around changes", () => {
    const rows = buildDiffRows("a\nb\nc\nd\ne\n", "a\nb\nC\nd\ne\n");
    const trimmed = rowsWithContext(rows, 0);

    expect(trimmed.map((row) => row.kind)).toEqual(["changed"]);
  });

  it("builds hunk rows with hunk-local diff grouping and stable line numbers", () => {
    const rows = buildHunkDiffRows({
      before: "whole old file not used",
      after: "whole new file not used",
      hunks: [
        {
          path: "/src/a.ts",
          beforeStartLine: 10,
          beforeEndLine: 12,
          afterStartLine: 12,
          afterEndLine: 14,
          oldText: "same before\nold1\nsame after",
          newText: "same before\nnew1\nsame after",
        },
      ],
    });

    expect(rows).toEqual([
      {
        kind: "meta",
        oldLineNumber: null,
        newLineNumber: null,
        oldText: "@@ -10,12 +12,14 @@",
        newText: "@@ -10,12 +12,14 @@",
      },
      {
        kind: "equal",
        oldLineNumber: 10,
        newLineNumber: 12,
        oldText: "same before",
        newText: "same before",
      },
      {
        kind: "changed",
        oldLineNumber: 11,
        newLineNumber: 13,
        oldText: "old1",
        newText: "new1",
      },
      {
        kind: "equal",
        oldLineNumber: 12,
        newLineNumber: 14,
        oldText: "same after",
        newText: "same after",
      },
    ]);
  });

  it("builds compact preview rows from raw before/after snippets", () => {
    const rows = buildPreviewRows("old", "new", 10);

    expect(rows.map((row) => row.kind)).toEqual(["meta", "removed", "added"]);
  });
});
