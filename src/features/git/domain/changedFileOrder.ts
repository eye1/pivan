import type { GitComparisonEntry } from "../../../shared/git";
import { splitFilePath } from "../../../parsers/path-helpers";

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

const scopeRank: Record<GitComparisonEntry["scope"], number> = {
  staged: 0,
  unstaged: 1,
  untracked: 2,
  branch: 3,
};

export function sortChangedEntries(entries: GitComparisonEntry[]): GitComparisonEntry[] {
  return [...entries].sort(
    (left, right) =>
      compareChangedFilePaths(left.path, right.path) ||
      scopeRank[left.scope] - scopeRank[right.scope],
  );
}
