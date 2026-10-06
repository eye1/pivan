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
    "/Users/eye1/work/pivan-workspace/tmp/E0005/T1200/source-worktrees/pivan/tools/pivan-harness/runtime/agent/rh-task-finalize.py:265:",
    "'/Users/eye1/Library/Application Support/com.pivan.app/repositories/pivan'",
    "/tmp/file.py:265",
    "/tmp/file.py:265:",
    "/tmp/file.py:265:8",
    "/tmp/file.py:265:8:",
    '"/tmp/file.py:265"',
    '"/tmp/file.py:265:"',
    "'/tmp/file.py:265:8'",
    "'/tmp/file.py:265:8:'",
    '"/tmp/file.py":265',
    '"/tmp/file.py":265:',
    '"/tmp/file.py":265:8',
    '"/tmp/file.py":265:8:',
    "/tmp/folder/",
    "/tmp/dotted.folder/",
    "/tmp/parent.dot/pivan",
    "/tmp/.env",
    "/tmp/name.",
  ])("omits entire non-file and diagnostic candidates: %s", (text) => {
    expect(toolLogReferences(text, "output", origin)).toEqual([]);
    expect(toolLogReferences(`command > ${text}`, "input", origin)).toEqual([]);
  });
  it.each([
    "command > /tmp/pivan",
    "command | tee /tmp/pivan",
    'command > "$PIVAN_TASK_SCRATCH/pivan"',
    'LOG=/tmp/pivan; command > "$LOG"',
    'LOG=/tmp/file.py:265:; command > "$LOG"',
    'LOG=/tmp/dotted.folder/; command | tee "$LOG"',
  ])("omits safely resolved rejected destinations: %s", (text) => {
    expect(toolLogReferences(text, "input", origin)).toEqual([]);
  });
  it.each(["a.log", "file.py", "result.jsonl", "archive.tar.gz", ".env.local", "dotted.folder"])(
    "retains lexical extensions and exact punctuation offsets: %s",
    (name) => {
      const text = `Saved (/tmp/${name}), /tmp/${name};`;
      const refs = toolLogReferences(text, "output", origin);
      expect(refs.map((ref) => ref.target)).toEqual([`/tmp/${name}`, `/tmp/${name}`]);
      expect(refs.map((ref) => text.slice(ref.start, ref.end))).toEqual([
        `/tmp/${name}`,
        `/tmp/${name}`,
      ]);
      expect(toolLogReferences(`command > ${name}`, "input", origin)[0].target).toBe(
        `/workspace/repo/${name}`,
      );
    },
  );
  it.each([
    [
      'npm test > "$PIVAN_TASK_SCRATCH/test-output.log" 2>&1',
      ["/workspace/tmp/E0005/T1185/test-output.log"],
    ],
    [
      'LOG="${PIVAN_TASK_SCRATCH}/build output.log"; command >> "$LOG"',
      ["/workspace/tmp/E0005/T1185/build output.log"],
    ],
    ['cd "$PIVAN_SOURCE_WORKTREE" && command 2> errors.out', ["/worktrees/pivan/task/errors.out"]],
    ['command | tee -a "${PIVAN_SOURCE_REPO_1_WORKTREE}/run.log"', ["/worktrees/one/task/run.log"]],
    ["command > /tmp/one.log 2>> /tmp/two.log", ["/tmp/one.log", "/tmp/two.log"]],
    ["command | tee /tmp/out.log 2>&1", ["/tmp/out.log"]],
    [
      'command > "${PIVAN_TASK_SCRATCH:-/unknown}/output.log"',
      ["/workspace/tmp/E0005/T1185/output.log"],
    ],
    ['command > /tmp/"a directory"/out.log', ["/tmp/a directory/out.log"]],
    ['LOG=/tmp/out.log\ncommand > "$LOG"', ["/tmp/out.log"]],
    ['command > "/tmp/while [quoted]*.log"', ["/tmp/while [quoted]*.log"]],
    ["command > '/tmp/$literal.log'", ["/tmp/$literal.log"]],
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
    "echo /tmp/no.log",
    "command < /tmp/no.log",
    "command 2>&1",
    "command # > /tmp/no.log",
    "python -c 'x > /tmp/no.log'",
    "command <<EOF\n > /tmp/no.log\nEOF",
    "command 2<<EOF\n > /tmp/no.log\nEOF",
    "for x in y; do command > /tmp/no.log; done",
    'if false; then LOG=/tmp/no.log; fi; command > "$LOG"',
    'unset PIVAN_TASK_SCRATCH; command > "$PIVAN_TASK_SCRATCH/out.log"',
    'f() { LOG=/tmp/no.log; }; f; command > "$LOG"',
    'IFS=:; command > "$PIVAN_TASK_SCRATCH/out.log"',
    "cd /tmp | command > relative.log",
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
      toolLogReferences("cd /missing; command > relative.log", "input", origin)[0].target,
    ).toBeUndefined();
    expect(
      toolLogReferences(
        'printf -v PIVAN_TASK_SCRATCH /other; command > "$PIVAN_TASK_SCRATCH/log"',
        "input",
        origin,
      )[0].target,
    ).toBeUndefined();
    expect(
      toolLogReferences("mutator; command > relative.log", "input", origin)[0].target,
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
    expect(toolLogReferences("command > out.log", "input")[0].target).toBeUndefined();
    expect(
      toolLogReferences('command > "$PIVAN_TASK_SCRATCH/out"', "input")[0].target,
    ).toBeUndefined();
    expect(toolLogReferences("command > /tmp/out.log", "input")[0].target).toBe("/tmp/out.log");
  });
  it.each([
    ["Full output saved to /tmp/generated-result.log.", ["/tmp/generated-result.log"]],
    [
      'Full output saved to "/workspace/tmp/a directory/result.jsonl"',
      ["/workspace/tmp/a directory/result.jsonl"],
    ],
    [
      "One /tmp/a.log, two /tmp/b.py; Unicode /tmp/日本語.log",
      ["/tmp/a.log", "/tmp/b.py", "/tmp/日本語.log"],
    ],
    ["Visit https://example.com/tmp/out or ordinary words", []],
    ['Saved to "/tmp/O\'Brien (output).log"', ["/tmp/O'Brien (output).log"]],
  ])("recognizes independently printed paths: %s", (text, targets) => {
    expect(toolLogReferences(text, "output", origin).map((ref) => ref.target)).toEqual(targets);
  });
  it("does not activate incomplete streaming targets", () => {
    for (const text of [
      "command > /tmp/part.log",
      'command > "$PIVAN_TASK_SCR',
      'command > "/tmp/a.log',
    ])
      expect(toolLogReferences(text, "input", origin, true)).toEqual([]);
    expect(toolLogReferences("command > /tmp/complete.log ", "input", origin, true)[0].target).toBe(
      "/tmp/complete.log",
    );
  });
  it("does not turn a scan-budget-cut output token into a different target", () => {
    const prefix = " ".repeat(65536 - 12);
    expect(toolLogReferences(prefix + "/tmp/log.txt-more", "output", origin, true)).toEqual([]);
    expect(toolLogReferences(prefix + "/tmp/log.txt next", "output", origin, true)[0].target).toBe(
      "/tmp/log.txt",
    );
  });
  it("freezes literal source aliases and bounds dense references", () => {
    const bound = { ...origin, pathAliases: { "/source-alias": "/physical/original" } };
    expect(toolLogReferences("command > /source-alias/log.txt", "input", bound)[0].target).toBe(
      "/physical/original/log.txt",
    );
    expect(toolLogReferences("/tmp/a.log ".repeat(10000), "output", origin)).toHaveLength(128);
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
      toolLogReferences('LOG=$PIVAN_TASK_SCRATCH/out.log; command > "$LOG"', "input", spaces)[0]
        .target,
    ).toBe("/workspace/a directory/out.log");
  });
  it("binds independent origins and observes later call context", () => {
    const text = 'command > "$PIVAN_SOURCE_WORKTREE/out.log"';
    const newer = {
      ...origin,
      toolCallId: "call-b",
      values: { ...origin.values, PIVAN_SOURCE_WORKTREE: "/worktrees/pivan/new" },
    };
    expect(toolLogReferences(text, "input", newer)[0].target).toBe("/worktrees/pivan/new/out.log");
    expect(toolLogReferences(text, "input", origin)[0].target).toBe(
      "/worktrees/pivan/task/out.log",
    );
  });
});
