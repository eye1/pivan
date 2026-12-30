// The hidden mark a session writes when it accepts an answer given in the operator's own words.
const MARK_START = "<!-- pivan-answered:";
const MARK_LINE = /^\s*<!-- pivan-answered:(.*?)-->\s*$/;

function readLines(text: string) {
  let codeFence = "";
  return text.split("\n").map((line) => {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (codeFence) {
      if (fence?.startsWith(codeFence) && line.trim() === fence) codeFence = "";
      return { line, inCode: true };
    }
    if (fence) codeFence = fence;
    return { line, inCode: Boolean(fence) };
  });
}

export function answeredMarks(text: string): string[][] {
  if (!text.includes(MARK_START)) return [];
  return readLines(text).flatMap(({ line, inCode }) => {
    const ids = inCode ? undefined : MARK_LINE.exec(line)?.[1];
    return ids === undefined ? [] : [ids.split(",").map((id) => id.trim())];
  });
}

/** `streaming` also hides a last line that may still grow into the mark. */
export function hideAnsweredMarks(text: string, streaming = false): string {
  if (!text.includes(streaming ? "<" : MARK_START)) return text;
  const lines = readLines(text);
  const kept = lines.filter(({ line, inCode }, index) => {
    if (inCode) return true;
    if (MARK_LINE.test(line)) return false;
    if (!streaming || index !== lines.length - 1) return true;
    const tail = line.trim();
    return !tail || !(MARK_START.startsWith(tail) || tail.startsWith(MARK_START));
  });
  return kept.length === lines.length
    ? text
    : kept
        .map(({ line }) => line)
        .join("\n")
        .trimEnd();
}
