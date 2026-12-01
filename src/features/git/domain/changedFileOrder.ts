import type { GitComparisonEntry } from "../../../shared/git";
import { splitFilePath } from "../../../parsers/path-helpers";

/**
 * Display order for changed-file lists: the displayed filename A–Z (case-insensitive,
 * natural numbers), then the folder, then the full path so equal paths sort stably.
 * Presentation only; Git collection and data shapes are unchanged.
 */
const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });

export function compareChangedFilePaths(left: string, right: string): number {
  const a = splitFilePath(left);
  const b = splitFilePath(right);
  return (
    collator.compare(a.filename, b.filename) ||
    collator.compare(a.dir, b.dir) ||
    (left < right ? -1 : left > right ? 1 : 0)
  );
}

/** Staged, unstaged, then untracked: the order kept for rows that share one path. */
const scopeRank: Record<GitComparisonEntry["scope"], number> = {
  staged: 0,
  unstaged: 1,
  untracked: 2,
  branch: 3,
};

/** Sorts unique paths in display order. */
export function sortChangedFilePaths(paths: string[]): string[] {
  return [...paths].sort(compareChangedFilePaths);
}

/** Sorts entries by displayed filename; rows for one path stay adjacent in scope order. */
export function sortChangedEntries(entries: GitComparisonEntry[]): GitComparisonEntry[] {
  return [...entries].sort(
    (left, right) =>
      compareChangedFilePaths(left.path, right.path) ||
      scopeRank[left.scope] - scopeRank[right.scope],
  );
}
