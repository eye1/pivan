/**
 * Pure utility functions for the Pi Harness Panel.
 * No React imports. No JSX.
 */

/**
 * Truncate a value's string representation to maxLen characters.
 * Used for compact display of tool inputs in the activity feed.
 */
export function truncateJson(val: unknown, maxLen = 80): string {
  const str = typeof val === "string" ? val : JSON.stringify(val);
  return str.length <= maxLen ? str : str.slice(0, maxLen) + "...";
}

/**
 * Detect whether a string contains diff-like content.
 * Recognises pi CLI format (+/- prefixed with line numbers)
 * and unified diff format (@@ hunks).
 */
export function isDiffContent(text: string): boolean {
  const lines = text.split("\n");
  if (lines.length < 2) return false;
  // Pi CLI format: +/- prefixed with line numbers
  const changed = lines.filter((l) => /^[+-]\s*\d/.test(l));
  if (changed.length >= 1) return true;
  // Also detect unified diff (@@ hunks)
  const hunks = lines.filter((l) => l.startsWith("@@"));
  if (hunks.length > 0) return true;
  return false;
}
