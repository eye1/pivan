import { describe, expect, it } from "vitest";
import {
  buildDiffRows,
  buildHunkDiffRows,
  buildPreviewRows,
  rowsWithContext,
} from "../shared/rendering/diffRows";

describe("diff row builders", () => {
  it("handles empty strings and trailing newlines", () => {
    expect(buildDiffRows("", "")).toEqual([]);
    expect(buildDiffRows("a\n", "a\n")).toEqual([
      { kind: "equal", oldLineNumber: 1, newLineNumber: 1, oldText: "a", newText: "a" },
    ]);
  });

  it("builds add-only, remove-only, and uneven changed rows", () => {
    expect(buildDiffRows("", "new\n")).toEqual([
      { kind: "added", oldLineNumber: null, newLineNumber: 1, oldText: "", newText: "new" },
    ]);
    expect(buildDiffRows("old\n", "")).toEqual([
      { kind: "removed", oldLineNumber: 1, newLineNumber: null, oldText: "old", newText: "" },
    ]);

    const uneven = buildDiffRows("one\ntwo\n", "one\nTWO\nthree\n");
    expect(uneven.map((row) => row.kind)).toEqual(["equal", "changed", "added"]);
    expect(uneven[2]).toMatchObject({ oldLineNumber: null, newLineNumber: 3, newText: "three" });
  });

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

  it("keeps unchanged or empty row sets unchanged and inserts meta gaps", () => {
    const unchanged = buildDiffRows("a\nb\n", "a\nb\n");
    expect(rowsWithContext([], 1)).toEqual([]);
    expect(rowsWithContext(unchanged, 1)).toEqual(unchanged);

    const rows = buildDiffRows("a\nb\nc\nd\ne\nf\n", "A\nb\nc\nd\ne\nF\n");
    const trimmed = rowsWithContext(rows, 0);

    expect(trimmed).toEqual([
      { kind: "changed", oldLineNumber: 1, newLineNumber: 1, oldText: "a", newText: "A" },
      { kind: "equal", oldLineNumber: null, newLineNumber: null, oldText: "…", newText: "…" },
      { kind: "changed", oldLineNumber: 6, newLineNumber: 6, oldText: "f", newText: "F" },
    ]);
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

  it("builds hunk rows for new/deleted files, separators, null starts, and add/remove-only changes", () => {
    const rows = buildHunkDiffRows({
      before: "",
      after: "",
      hunks: [
        {
          path: "/new.ts",
          beforeStartLine: null,
          beforeEndLine: null,
          afterStartLine: 1,
          afterEndLine: 2,
          oldText: "",
          newText: "first\nsecond",
        },
        {
          path: "/deleted.ts",
          beforeStartLine: 7,
          beforeEndLine: 8,
          afterStartLine: null,
          afterEndLine: null,
          oldText: "gone\nnow",
          newText: "",
        },
        {
          path: "/unknown.ts",
          beforeStartLine: null,
          beforeEndLine: null,
          afterStartLine: null,
          afterEndLine: null,
          oldText: "old",
          newText: "new",
        },
      ],
    });

    expect(rows.map((row) => row.kind)).toEqual([
      "meta",
      "added",
      "added",
      "meta",
      "meta",
      "removed",
      "removed",
      "meta",
      "meta",
      "changed",
    ]);
    expect(rows[0].oldText).toBe("@@ new file +1,2 @@");
    expect(rows[4].oldText).toBe("@@ -7,8 deleted @@");
    expect(rows[9]).toMatchObject({
      oldLineNumber: null,
      newLineNumber: null,
      oldText: "old",
      newText: "new",
    });
  });

  it("builds compact preview rows from raw before/after snippets", () => {
    const rows = buildPreviewRows("old", "new", 10);

    expect(rows.map((row) => row.kind)).toEqual(["meta", "removed", "added"]);
  });

  it("builds preview rows for empty, truncation, and odd max-line boundaries", () => {
    expect(buildPreviewRows("", "", 3)).toEqual([
      {
        kind: "meta",
        oldLineNumber: null,
        newLineNumber: null,
        oldText: "@@ preview @@",
        newText: "@@ preview @@",
      },
    ]);

    const odd = buildPreviewRows("o1\no2\no3", "n1\nn2\nn3", 3);
    expect(odd.map((row) => row.kind)).toEqual(["meta", "removed", "added"]);
    expect(odd.map((row) => row.oldText || row.newText)).toEqual(["@@ preview @@", "o1", "n1"]);

    const even = buildPreviewRows("o1\no2\no3", "n1\nn2\nn3", 4);
    expect(even.map((row) => row.oldText || row.newText)).toEqual([
      "@@ preview @@",
      "o1",
      "o2",
      "n1",
      "n2",
    ]);
  });
});
