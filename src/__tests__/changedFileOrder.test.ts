import { describe, expect, it } from "vitest";
import {
  compareChangedFilePaths,
  sortChangedEntries,
} from "../features/git/domain/changedFileOrder";

const sortChangedFilePaths = (paths: string[]) => [...paths].sort(compareChangedFilePaths);
import type { GitComparisonEntry } from "../shared/git";

function entry(path: string, scope: GitComparisonEntry["scope"]): GitComparisonEntry {
  return { path, oldPath: null, status: "M", scope };
}

describe("changed-file display order", () => {
  it("sorts by displayed filename, ignoring case and folders", () => {
    const paths = [
      "src/piAuth.ts",
      "eslint.config.mjs",
      "src/epicTaskTemplates.ts",
      "about.ts",
      "src/Button.tsx",
      "docs/ciMonitor.ts",
    ];
    expect(sortChangedFilePaths(paths)).toEqual([
      "about.ts",
      "src/Button.tsx",
      "docs/ciMonitor.ts",
      "src/epicTaskTemplates.ts",
      "eslint.config.mjs",
      "src/piAuth.ts",
    ]);
  });

  it("compares natural numbers so file2 precedes file10", () => {
    expect(sortChangedFilePaths(["file10.ts", "file2.ts", "File1.ts"])).toEqual([
      "File1.ts",
      "file2.ts",
      "file10.ts",
    ]);
  });

  it("breaks equal filenames by folder", () => {
    expect(sortChangedFilePaths(["b/x.ts", "a/x.ts"])).toEqual(["a/x.ts", "b/x.ts"]);
  });

  it("keeps rows for one path adjacent in staged, unstaged, untracked order", () => {
    const entries = [
      entry("z/readme.md", "untracked"),
      entry("a/readme.md", "unstaged"),
      entry("a/readme.md", "staged"),
      entry("b/alpha.md", "untracked"),
    ];
    expect(sortChangedEntries(entries).map((e) => `${e.path}:${e.scope}`)).toEqual([
      "b/alpha.md:untracked",
      "a/readme.md:staged",
      "a/readme.md:unstaged",
      "z/readme.md:untracked",
    ]);
  });

  it("does not mutate its input", () => {
    const paths = ["b.ts", "a.ts"];
    sortChangedFilePaths(paths);
    expect(paths).toEqual(["b.ts", "a.ts"]);
  });
});
