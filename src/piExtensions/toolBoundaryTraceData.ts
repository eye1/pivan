import {
  escapeRegExp,
  findSimpleShellSegments,
  parseWholeShellWords,
  type AllowedRoots,
  type WholeShellWord,
} from "./toolBoundaryLegacy.ts";

function hasStableTaskBinding(
  command: string,
  segments: Array<{ start: number; end: number }>,
): boolean {
  return segments.every((segment) =>
    /^\s*(?:node|python3|git|rg|grep|ls|head|tail|wc|true|pivan-harness)(?:[ \t]|$)/.test(
      command.slice(segment.start, segment.end),
    ),
  );
}

function isProvenTaskTraceAppend(
  words: WholeShellWord[] | undefined,
  roots: AllowedRoots,
  stableTaskBinding: boolean,
): words is WholeShellWord[] {
  if (!words || !roots.workspaceRoot?.startsWith("/")) return false;
  const taskTrace = new RegExp(
    `^${escapeRegExp(roots.workspaceRoot)}/epics/E[0-9]{4}-[A-Za-z0-9-]+/T[0-9]{4}-[A-Za-z0-9-]+/trace\\.md$`,
  );
  const target = words[3];
  const boundTarget =
    stableTaskBinding &&
    roots.taskPath &&
    target &&
    /^"\$(?:PIVAN_TASK_PATH|\{PIVAN_TASK_PATH\})\/trace\.md"$/.test(target.raw)
      ? `${roots.taskPath}/trace.md`
      : target?.text;
  return !(
    words[0]?.raw !== "pivan-harness" ||
    words[1]?.raw !== "trace" ||
    words[2]?.raw !== "append" ||
    !taskTrace.test(boundTarget ?? "") ||
    words.some((word, index) => index !== 3 && /[$`\\]/.test(word.text)) ||
    (boundTarget === target?.text && /[$`\\]/.test(target?.text ?? ""))
  );
}

export function findTraceDurationSpans(command: string, roots: AllowedRoots) {
  if (!roots.workspaceRoot?.startsWith("/")) return [];
  const segments = findSimpleShellSegments(command, true);
  const stableTaskBinding = hasStableTaskBinding(command, segments);
  return segments.flatMap((segment) => {
    if (segment.piped || segment.redirected) return [];
    const words = parseWholeShellWords(command.slice(segment.start, segment.end));
    if (!isProvenTaskTraceAppend(words, roots, stableTaskBinding) || words.length % 2 !== 0)
      return [];
    const spans: Array<{ start: number; end: number }> = [];
    for (let index = 4; index < words.length; index += 2) {
      const bullet = words[index + 1];
      if (!["--bullet", "--note"].includes(words[index].raw) || !/^["']/.test(bullet.raw))
        return [];
      const duration =
        /(?:^|[\s([{,:;!?])(~\d+(?:\.\d+)?(?:ms|s|m|h))(?=$|[\s)\]},:;!?]|\.(?=$|\s))/g;
      for (const match of bullet.text.matchAll(duration)) {
        const start = segment.start + bullet.start + 1 + (match.index ?? 0) + match[0].indexOf("~");
        spans.push({ start, end: start + 1 });
      }
    }
    return spans;
  });
}

export function findTraceStdinBodySpans(command: string, roots: AllowedRoots) {
  if (!command.includes("<<") || command.includes("\r")) return [];
  let offset = 0;
  const lines = command.split("\n").map((text) => {
    const line = { text, start: offset };
    offset += text.length + 1;
    return line;
  });
  let heredoc:
    { header: string; headerStart: number; token: number; terminator: number } | undefined;
  let body: { start: number; end: number } | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].text.includes("<<")) continue;
    const match = /^([^<]*)<<'([A-Za-z_][A-Za-z0-9_]*)'[ \t]*$/.exec(lines[index].text);
    if (!match || heredoc) return [];
    const end = lines.findIndex((line, at) => at > index && line.text === match[2]);
    if (end < 0) return [];
    heredoc = {
      header: match[1],
      headerStart: lines[index].start,
      token: lines[index].start + match[1].length,
      terminator: lines[end].start + lines[end].text.length,
    };
    body = { start: lines[index].start + lines[index].text.length + 1, end: lines[end].start };
    index = end;
  }
  if (!heredoc || !body) return [];
  const reduced =
    command.slice(0, heredoc.token) +
    command.slice(heredoc.token, heredoc.terminator).replace(/[^\n]/g, " ") +
    command.slice(heredoc.terminator);
  const segments = findSimpleShellSegments(reduced, true);
  const header = segments.find(
    (segment) =>
      segment.start >= heredoc.headerStart &&
      reduced.slice(segment.start, segment.end).trim() === heredoc.header.trim(),
  );
  const words = header && parseWholeShellWords(heredoc.header.trim());
  if (
    !header ||
    header.piped ||
    header.redirected ||
    !isProvenTaskTraceAppend(
      words,
      roots,
      hasStableTaskBinding(
        reduced,
        segments.filter((segment) => segment.start <= header.start),
      ),
    ) ||
    words.length !== 5 ||
    words[4].raw !== "--stdin"
  )
    return [];
  return [body];
}
