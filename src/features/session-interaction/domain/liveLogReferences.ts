import { eligibleLiveLogPath } from "../../../shared/liveLogs";
export type LogReference = { start: number; end: number; path: string };

/** Literal tokens only. Never evaluate shell, probe files, or infer an activity's cwd. */
export function liveLogReferences(
  text: string,
  workspace: string,
  cwd?: string,
  complete = true,
): LogReference[] {
  const references: LogReference[] = [];
  const relativeAllowed = cwd === workspace && !/(?:^|[;|&\s])cd\s/.test(text);
  const delimiter = /[\s;|&<>()]/;
  let i = 0;
  while (i < text.length) {
    if (delimiter.test(text[i])) {
      i++;
      continue;
    }
    const tokenStart = i;
    const assignment = text.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*=/)?.[0];
    if (assignment) i += assignment.length;
    let start = i;
    let end: number;
    const quote = text[i] === "'" || text[i] === '"' ? text[i++] : null;
    if (quote) {
      start = i;
      while (i < text.length && text[i] !== quote) i++;
      if (i === text.length) break;
      end = i++;
      if (!complete && i === text.length) continue;
      if (i < text.length && !delimiter.test(text[i])) {
        while (i < text.length && !delimiter.test(text[i])) i++;
        continue;
      }
    } else {
      while (i < text.length && !delimiter.test(text[i])) i++;
      end = i;
      if (!complete && i === text.length) continue;
    }
    const literal = text.slice(start, end);
    if (!quote && /["']/.test(literal)) continue;
    // A quote embedded in another shell word must not create an independently actionable path.
    if (tokenStart > 0 && !delimiter.test(text[tokenStart - 1])) continue;
    const absolute = literal.startsWith("/")
      ? literal
      : relativeAllowed && /^(?:\.\/)?tmp\//.test(literal)
        ? `${workspace}/${literal.replace(/^\.\//, "")}`
        : "";
    const path = eligibleLiveLogPath(workspace, absolute);
    if (path) references.push({ start, end, path });
  }
  return references;
}
