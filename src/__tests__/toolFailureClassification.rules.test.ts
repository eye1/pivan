import { describe, expect, it } from "vitest";
import { classifyToolFailure, type ToolFailureClass } from "../shared/toolFailureClassification";

type Case = [name: string, tool: string, text: string, expected: ToolFailureClass];

const CASES: Case[] = [
  // missing-path
  [
    "bash ENOENT from the shell",
    "bash",
    "cat: docs/x.md: No such file or directory",
    "missing-path",
  ],
  ["bash cd failure", "bash", "bash: cd: nope: No such file or directory", "missing-path"],
  ["not a git repository", "bash", "fatal: not a git repository (or any parent)", "missing-path"],
  ["working directory missing", "bash", "Working directory does not exist: /x", "missing-path"],
  ["read ENOENT", "read", "ENOENT: no such file or directory, open '/x'", "missing-path"],
  ["edit ENOENT", "edit", "Could not edit file: /x. ENOENT: no such file", "missing-path"],
  // edit-mismatch
  ["edit exact text", "edit", "Could not find the exact text in a.ts.", "edit-mismatch"],
  ["edit indexed", "edit", "Could not find edits[2] in a.ts", "edit-mismatch"],
  ["edit occurrences", "edit", "Found 3 occurrences of the text in a.ts", "edit-mismatch"],
  ["edit no changes", "edit", "No changes made to a.ts.", "edit-mismatch"],
  ["edit empty oldText", "edit", "oldText must not be empty", "edit-mismatch"],
  ["edit overlap", "edit", "edits[0] and edits[1] overlap in a.ts", "edit-mismatch"],
  ["edit invalid input", "edit", "Edit tool input is invalid", "edit-mismatch"],
  // cli-misuse
  ["usage", "bash", "usage: pivan-harness trace [-h]", "cli-misuse"],
  ["unrecognized argument", "bash", "error: unrecognized arguments: --foo", "cli-misuse"],
  ["unknown option", "bash", "rg: unknown option --bogus", "cli-misuse"],
  ["cannot combine", "bash", "--bookkeeping cannot combine with --repo", "cli-misuse"],
  ["command not found", "bash", "bash: jqq: command not found", "cli-misuse"],
  ["python missing module", "bash", "ModuleNotFoundError: No module named 'yaml'", "cli-misuse"],
  ["invalid timeout", "bash", "Invalid timeout: abc", "cli-misuse"],
  // shell-syntax
  [
    "syntax error",
    "bash",
    "bash: -c: line 1: syntax error near unexpected token `)'",
    "shell-syntax",
  ],
  ["unexpected EOF", "bash", "unexpected EOF while looking for matching `\"'", "shell-syntax"],
  ["unterminated quote", "bash", "zsh: unterminated quoted string", "shell-syntax"],
  ["parse error", "bash", "zsh: parse error near `\\n'", "shell-syntax"],
  // guard-block
  ["guard block bash", "bash", "Blocked by Pivan tool boundary: broad root", "guard-block"],
  ["guard block read", "read", "Blocked by Pivan tool boundary: privacy root", "guard-block"],
  // timeout
  ["bash timeout", "bash", "Command timed out after 120 seconds", "timeout"],
  // read-offset
  ["read offset", "read", "Offset 900 is beyond end of file (40 lines)", "read-offset"],
  // expected / unclassified
  ["failing tests", "bash", "FAIL a.test.ts\nCommand exited with code 1", "expected"],
  ["rg no match", "bash", "Command exited with code 1", "expected"],
  ["git diff --exit-code", "bash", "diff --git a/x b/x\nCommand exited with code 1", "expected"],
  ["task-ci-wait exit 2", "bash", "Command exited with code 2", "expected"],
  ["unknown tool", "custom_tool", "something went wrong", "expected"],
  ["edit-like text on bash", "bash", "Could not find the exact text", "expected"],
  ["offset text on bash", "bash", "beyond end of file", "expected"],
  ["operator cancel", "bash", "Command aborted", "aborted"],
];

describe("classifyToolFailure", () => {
  it.each(CASES)("%s", (_name, tool, text, expected) => {
    expect(classifyToolFailure(tool, text)).toBe(expected);
  });

  it("matches case-insensitively", () => {
    expect(classifyToolFailure("bash", "COMMAND TIMED OUT AFTER 5 SECONDS")).toBe("timeout");
  });

  it("keeps a failing test that mentions ENOENT an expected exit", () => {
    const text =
      "Error: ENOENT: no such file or directory, open 'fixture.json'\n    at test\nCommand exited with code 1";
    expect(classifyToolFailure("bash", text)).toBe("expected");
  });

  it("applies precedence: guard-block, edit-mismatch, timeout, syntax, cli, path", () => {
    expect(
      classifyToolFailure(
        "edit",
        "Blocked by Pivan tool boundary: x. Could not find the exact text",
      ),
    ).toBe("guard-block");
    expect(
      classifyToolFailure(
        "edit",
        "Could not find the exact text in ENOENT no such file or directory",
      ),
    ).toBe("edit-mismatch");
    expect(classifyToolFailure("bash", "Command timed out after 5 seconds\nsyntax error")).toBe(
      "timeout",
    );
    expect(
      classifyToolFailure("bash", "syntax error\nusage: x\ncat: a: No such file or directory"),
    ).toBe("shell-syntax");
    expect(classifyToolFailure("bash", "usage: x\ncat: a: No such file or directory")).toBe(
      "cli-misuse",
    );
  });
});
