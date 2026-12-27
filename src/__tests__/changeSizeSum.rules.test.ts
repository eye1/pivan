import { expect, it } from "vitest";
import { changeSizeNote, sumChangeSizes, type ChangeSizeBreakdown } from "../shared/changeSize";

function counts(n: number) {
  return {
    files: n,
    linesAdded: 2 * n,
    linesRemoved: 3 * n,
    charsAdded: 40 * n,
    charsRemoved: 90 * n,
  };
}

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
  const first: ChangeSizeBreakdown = {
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
  expect(changeSizeNote(sum)).toMatch(/figures are incomplete/);
});
