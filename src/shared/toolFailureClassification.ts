export const WASTE_KINDS = [
  "guard-block",
  "edit-mismatch",
  "read-offset",
  "timeout",
  "shell-syntax",
  "cli-misuse",
  "missing-path",
] as const;

export type WasteKind = (typeof WASTE_KINDS)[number];
export type ToolFailureClass = WasteKind | "expected" | "aborted";

export const WASTE_KIND_LABELS: Record<WasteKind, string> = {
  "missing-path": "missing path",
  "edit-mismatch": "edit mismatch",
  "cli-misuse": "CLI misuse",
  "shell-syntax": "shell syntax",
  "guard-block": "guard block",
  timeout: "timeout",
  "read-offset": "read offset",
};

const EDIT_MISMATCH =
  /could not find (?:the exact text|edits\[)|found \d+ occurrences of|no changes made to|oldtext must not be empty|edits\[\d+\] and edits\[\d+\] overlap|edit tool input is invalid/i;
const SHELL_SYNTAX =
  /syntax error|unexpected eof|unterminated quoted string|parse error near|unmatched (?:quote|bracket|paren|["'`()[\]{}])/i;
const CLI_MISUSE =
  /\busage:|unrecognized arguments?|unknown option|invalid option|illegal option|cannot combine|command not found|modulenotfounderror|no module named|invalid timeout/i;
const MISSING_PATH_ANY =
  /enoent|no such file or directory|not a git repository|working directory does not exist|path does not exist|file not found/i;
const SHELL_NO_SUCH_FILE =
  /^\S[^\n]*: no such file or directory\s*$|^(?:ba|z)?sh(?::\d+)?:\s*no such file or directory:/i;
function bashReportsMissingPath(text: string): boolean {
  if (/not a git repository|working directory does not exist/i.test(text)) return true;
  return text
    .split("\n")
    .some((line) => !/enoent/i.test(line) && SHELL_NO_SUCH_FILE.test(line.trim()));
}

export function classifyToolFailure(toolName: string, text: string): ToolFailureClass {
  const tool = toolName.trim().toLowerCase();
  if (/^command aborted/i.test(text.trim())) return "aborted";
  if (/blocked by pivan tool boundary/i.test(text)) return "guard-block";
  if (tool === "edit" && EDIT_MISMATCH.test(text)) return "edit-mismatch";
  if (tool === "read" && /beyond end of file/i.test(text)) return "read-offset";
  if (tool === "bash") {
    if (/command timed out after/i.test(text)) return "timeout";
    if (SHELL_SYNTAX.test(text)) return "shell-syntax";
    if (CLI_MISUSE.test(text)) return "cli-misuse";
    if (bashReportsMissingPath(text)) return "missing-path";
    return "expected";
  }
  if (MISSING_PATH_ANY.test(text)) return "missing-path";
  return "expected";
}
