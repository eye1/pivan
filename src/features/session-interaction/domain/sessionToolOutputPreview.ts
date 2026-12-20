import { SESSION_OUTPUT_LINE_LIMIT } from "./sessionOutputLimit";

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
