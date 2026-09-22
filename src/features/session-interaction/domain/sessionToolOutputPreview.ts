const SESSION_OUTPUT_LINE_LIMIT = 1000;

/** Count logical LF/CRLF lines, retaining blank lines but not a final terminator's empty segment. */
export function sessionToolOutputPreview(content: string): {
  preview: string;
  omittedLineCount: number;
} {
  const lines = content === "" ? [] : content.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  const omittedLineCount = Math.max(0, lines.length - SESSION_OUTPUT_LINE_LIMIT);
  return {
    preview: omittedLineCount
      ? lines.slice(-SESSION_OUTPUT_LINE_LIMIT).join("\n") + (content.endsWith("\n") ? "\n" : "")
      : content,
    omittedLineCount,
  };
}
