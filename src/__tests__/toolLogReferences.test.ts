import { describe, expect, it } from "vitest";
import { toolLogReferences } from "../features/session-interaction/domain/toolLogReferences";
import type { ToolLogOrigin } from "../shared/toolLogOrigin";
const origin: ToolLogOrigin = {
  workspaceRoot: "/workspace",
  cwd: "/workspace/repo",
  sessionId: "session-a",
  toolCallId: "call-a",
  values: {
    PIVAN_TASK_SCRATCH: "/workspace/tmp/E0005/T1185",
    PIVAN_SOURCE_WORKTREE: "/worktrees/pivan/task",
    PIVAN_SOURCE_REPO_1_WORKTREE: "/worktrees/one/task",
    PIVAN_WORKSPACE_ROOT: "/workspace",
  },
};
describe("tool log references", () => {
  it.each([
    [
      'npm test > "$PIVAN_TASK_SCRATCH/test-output" 2>&1',
      ["/workspace/tmp/E0005/T1185/test-output"],
    ],
    [
      'LOG="${PIVAN_TASK_SCRATCH}/build output"; command >> "$LOG"',
      ["/workspace/tmp/E0005/T1185/build output"],
    ],
    ['cd "$PIVAN_SOURCE_WORKTREE" && command 2> errors.out', ["/worktrees/pivan/task/errors.out"]],
    ['command | tee -a "${PIVAN_SOURCE_REPO_1_WORKTREE}/run-log"', ["/worktrees/one/task/run-log"]],
    ["command > /tmp/one 2>> /tmp/two", ["/tmp/one", "/tmp/two"]],
    ["command | tee /tmp/out 2>&1", ["/tmp/out"]],
    ['command > "${PIVAN_TASK_SCRATCH:-/unknown}/output"', ["/workspace/tmp/E0005/T1185/output"]],
    ['command > /tmp/"a directory"/out', ["/tmp/a directory/out"]],
    ['LOG=/tmp/out\ncommand > "$LOG"', ["/tmp/out"]],
    ['command > "/tmp/while [quoted]*"', ["/tmp/while [quoted]*"]],
    ["command > '/tmp/$literal'", ["/tmp/$literal"]],
  ])("resolves only explicit destinations: %s", (text, targets) => {
    const refs = toolLogReferences(text, "input", origin);
    expect(refs.map((ref) => ref.target)).toEqual(targets);
    let rebuilt = "",
      offset = 0;
    for (const ref of refs) {
      rebuilt += text.slice(offset, ref.start) + text.slice(ref.start, ref.end);
      offset = ref.end;
    }
    expect(rebuilt + text.slice(offset)).toBe(text);
  });
  it.each([
    "echo /tmp/no",
    "command < /tmp/no",
    "command 2>&1",
    "command # > /tmp/no",
    "python -c 'x > /tmp/no'",
    "command <<EOF\n > /tmp/no\nEOF",
    "command 2<<EOF\n > /tmp/no\nEOF",
    "for x in y; do command > /tmp/no; done",
    'if false; then LOG=/tmp/no; fi; command > "$LOG"',
    'unset PIVAN_TASK_SCRATCH; command > "$PIVAN_TASK_SCRATCH/out"',
    'f() { LOG=/tmp/no; }; f; command > "$LOG"',
    'IFS=:; command > "$PIVAN_TASK_SCRATCH/out"',
    "cd /tmp | command > relative",
  ])("does not link non-destinations: %s", (text) => {
    expect(toolLogReferences(text, "input", origin)).toEqual([]);
  });
  it.each([
    "command > '$PIVAN_TASK_SCRATCH/out'",
    'command > "$SECRET/out"',
    'command > "${UNKNOWN:-/tmp/out}"',
    "command > *.out",
  ])("leaves unsupported expansions unresolved: %s", (text) => {
    expect(toolLogReferences(text, "input", origin)[0]?.target).toBeUndefined();
  });
  it("does not assume a failed cd or arbitrary earlier command preserved invocation facts", () => {
    expect(
      toolLogReferences("cd /missing; command > relative", "input", origin)[0].target,
    ).toBeUndefined();
    expect(
      toolLogReferences(
        'printf -v PIVAN_TASK_SCRATCH /other; command > "$PIVAN_TASK_SCRATCH/log"',
        "input",
        origin,
      )[0].target,
    ).toBeUndefined();
    expect(
      toolLogReferences("mutator; command > relative", "input", origin)[0].target,
    ).toBeUndefined();
    expect(
      toolLogReferences("cd /missing && first || command > relative", "input", origin),
    ).toEqual([]);
    expect(toolLogReferences('LOG=/tmp/out && first & command > "$LOG"', "input", origin)).toEqual(
      [],
    );
  });
  it("does not mistake command-local assignment for earlier expansion context", () => {
    expect(
      toolLogReferences('LOG=/tmp/out command > "$LOG"', "input", origin)[0].target,
    ).toBeUndefined();
  });
  it("requires historical proof for relative and variable paths, not current selection", () => {
    expect(toolLogReferences("command > out", "input")[0].target).toBeUndefined();
    expect(
      toolLogReferences('command > "$PIVAN_TASK_SCRATCH/out"', "input")[0].target,
    ).toBeUndefined();
    expect(toolLogReferences("command > /tmp/out", "input")[0].target).toBe("/tmp/out");
  });
  it.each([
    ["Full output saved to /tmp/generated-result.", ["/tmp/generated-result"]],
    [
      'Full output saved to "/workspace/tmp/a directory/result.jsonl"',
      ["/workspace/tmp/a directory/result.jsonl"],
    ],
    ["One /tmp/a, two /tmp/b; Unicode /tmp/日本語", ["/tmp/a", "/tmp/b", "/tmp/日本語"]],
    ["Visit https://example.com/tmp/out or ordinary words", []],
    ['Saved to "/tmp/O\'Brien (output)"', ["/tmp/O'Brien (output)"]],
  ])("recognizes independently printed paths: %s", (text, targets) => {
    expect(toolLogReferences(text, "output", origin).map((ref) => ref.target)).toEqual(targets);
  });
  it("does not activate incomplete streaming targets", () => {
    for (const text of ["command > /tmp/part", 'command > "$PIVAN_TASK_SCR', 'command > "/tmp/a'])
      expect(toolLogReferences(text, "input", origin, true)).toEqual([]);
    expect(toolLogReferences("command > /tmp/complete ", "input", origin, true)[0].target).toBe(
      "/tmp/complete",
    );
  });
  it("does not turn a scan-budget-cut output token into a different target", () => {
    const prefix = " ".repeat(65536 - 8);
    expect(toolLogReferences(prefix + "/tmp/log-more", "output", origin, true)).toEqual([]);
    expect(toolLogReferences(prefix + "/tmp/log next", "output", origin, true)[0].target).toBe(
      "/tmp/log",
    );
  });
  it("freezes literal source aliases and bounds dense references", () => {
    const bound = { ...origin, pathAliases: { "/source-alias": "/physical/original" } };
    expect(toolLogReferences("command > /source-alias/log", "input", bound)[0].target).toBe(
      "/physical/original/log",
    );
    expect(toolLogReferences("/tmp/a ".repeat(10000), "output", origin)).toHaveLength(128);
  });
  it("does not promote pipeline-local assignment to parent-shell provenance", () => {
    expect(
      toolLogReferences('LOG=/tmp/out | command; next > "$LOG"', "input", origin)[0].target,
    ).toBeUndefined();
    const spaces = { ...origin, values: { PIVAN_TASK_SCRATCH: "/workspace/a directory" } };
    expect(
      toolLogReferences("command > $PIVAN_TASK_SCRATCH/out", "input", spaces)[0].target,
    ).toBeUndefined();
    expect(
      toolLogReferences('LOG=$PIVAN_TASK_SCRATCH/out; command > "$LOG"', "input", spaces)[0].target,
    ).toBe("/workspace/a directory/out");
  });
  it("binds independent origins and observes later call context", () => {
    const text = 'command > "$PIVAN_SOURCE_WORKTREE/out"';
    const newer = {
      ...origin,
      toolCallId: "call-b",
      values: { ...origin.values, PIVAN_SOURCE_WORKTREE: "/worktrees/pivan/new" },
    };
    expect(toolLogReferences(text, "input", newer)[0].target).toBe("/worktrees/pivan/new/out");
    expect(toolLogReferences(text, "input", origin)[0].target).toBe("/worktrees/pivan/task/out");
  });
});
