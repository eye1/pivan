import { expect, it } from "vitest";
import {
  changeSizeNote,
  parseRecordedChangeSize,
  sumChangeSizes,
  type ChangeSize,
  type ChangeSizeBreakdown,
} from "../shared/changeSize";

function counts(n: number) {
  return {
    files: n,
    linesAdded: 2 * n,
    linesRemoved: 3 * n,
    charsAdded: 40 * n,
    charsRemoved: 90 * n,
  };
}

const recordedSize = {
  schemaVersion: 1,
  baseCommit: "base",
  mergeCommit: null,
  measuredAt: "2026-12-31T12:00:00Z",
  rulesSource: "repo",
  rulesVersion: "2",
  renameCount: 2,
  binaryFiles: 1,
  totals: { headline: counts(3), all: counts(3) },
  categories: [],
};

it.each([
  { name: "complete measurement", truncated: false, reason: null, note: "" },
  {
    name: "truncated measurement",
    truncated: true,
    reason: null,
    note: "Very large change: figures are incomplete.",
  },
  {
    name: "fallback measurement",
    truncated: false,
    reason: "invalid rules",
    note: "Default rules · fell back to defaults: invalid rules",
  },
])("shows only the warning for a $name", ({ truncated, reason, note }) => {
  const size = parseRecordedChangeSize({
    ...recordedSize,
    rulesSource: reason ? "default" : recordedSize.rulesSource,
    fallback: { used: reason !== null, reason },
    truncated,
  });
  expect(size).toBeDefined();
  expect(changeSizeNote(size!)).toBe(note);
});

it("sums PR measurements by category and language in measurement order", () => {
  const docs = {
    ...counts(2),
    id: "docs",
    label: "Docs",
    headline: true,
    languages: [{ ...counts(2), language: "Markdown" }],
  };
  const generated = {
    ...counts(1),
    id: "generated",
    label: "Lockfiles / generated",
    headline: false,
    languages: [{ ...counts(1), language: "Lockfile" }],
  };
  const production = { id: "production", label: "Production code", headline: true };
  const first: ChangeSize = {
    schemaVersion: 1,
    baseCommit: "base",
    mergeCommit: null,
    fallback: { used: true, reason: "invalid rules" },
    truncated: false,
    totals: { headline: counts(2), all: counts(3) },
    categories: [docs, generated],
  };
  const second: ChangeSizeBreakdown = {
    truncated: true,
    totals: { headline: counts(3), all: counts(3) },
    categories: [
      { ...production, ...counts(3), languages: [{ ...counts(3), language: "TypeScript" }] },
    ],
  };
  const third: ChangeSizeBreakdown = {
    truncated: false,
    totals: { headline: counts(3), all: counts(3) },
    categories: [
      {
        ...production,
        ...counts(3),
        languages: [
          { ...counts(2), language: "Rust" },
          { ...counts(1), language: "TypeScript" },
        ],
      },
    ],
  };
  const sum = sumChangeSizes([first, second, third]);
  expect(sum).toEqual({
    truncated: true,
    totals: { headline: counts(8), all: counts(9) },
    categories: [
      {
        ...production,
        ...counts(6),
        languages: [
          { ...counts(2), language: "Rust" },
          { ...counts(4), language: "TypeScript" },
        ],
      },
      docs,
      generated,
    ],
  });
  expect(second.categories[0].languages).toEqual([{ ...counts(3), language: "TypeScript" }]);
  expect(changeSizeNote(sum)).toBe("Very large change: figures are incomplete.");
});
