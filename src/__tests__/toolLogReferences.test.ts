import { describe, expect, it } from "vitest";
import { toolLogReferences } from "../features/session-interaction/domain/toolLogReferences";
import type { ToolLogOrigin } from "../shared/toolLogOrigin";
const origin: ToolLogOrigin = {
  workspaceRoot: "/workspace",
  cwd: "/workspace/repo",
  sessionId: "session-a",
  toolCallId: "call-a",
  values: {
    PIVAN_TASK_SCRATCH: "/workspace/scratch.noindex/E0005/T1185",
    PIVAN_SOURCE_WORKTREE: "/worktrees/pivan/task",
    PIVAN_SOURCE_REPO_1_WORKTREE: "/worktrees/one/task",
    PIVAN_WORKSPACE_ROOT: "/workspace",
  },
};
describe("tool log references", () => {
  it.each([
    "/Users/eye1/work/pivan-workspace/scratch.noindex/E0005/T1200/source-worktrees/pivan/tools/pivan-harness/runtime/agent/rh-task-finalize.py:265:",
    "'/Users/eye1/Library/Application Support/com.pivan.app/repositories/pivan'",
    "/tmp/file.py:265",
    "/tmp/file.py:265:",
    "/tmp/file.py:265:8",
    "/tmp/file.py:265:8:",
    "/tmp/README.md:26:release_note_required: true",
    "/tmp/README.md:38:## No release note required",
    "/tmp/README.md:40:[Omitted long matching line]",
    "/tmp/README.md:42:release_note_required: false",
    "/tmp/README.md:49:release_note_required",
    "/tmp/README.md:54:Note fragments are validated",
    "/tmp/file.py:26:8:message.with.extension",
    "/tmp/file.py:26:message.log),",
    '"/tmp/file.py:26:matched text.log"',
    "'/tmp/file.py:26:8:matched text.log'",
    '"/tmp/file.py":26:matched-text.log',
    "'/tmp/file.py':26:8:matched-text.log",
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
    'LOG="${PIVAN_TASK_SCRATCH}/file.py:26:matched text.log"; command > "$LOG"',
    'LOG="${PIVAN_TASK_SCRATCH}/file.py:26:8:matched text.log"; command | tee "$LOG"',
    'command > "$PIVAN_TASK_SCRATCH/file.py:26:message.log"',
    'command | tee "$PIVAN_TASK_SCRATCH/file.py:26:8:message.log"',
    'tail "$PIVAN_TASK_SCRATCH/file.py:26:message.log"',
    'LOG=/tmp/dotted.folder/; command | tee "$LOG"',
  ])("omits safely resolved rejected destinations: %s", (text) => {
    expect(toolLogReferences(text, "input", origin)).toEqual([]);
  });
  it.each(["input", "output"] as const)(
    "rejects visible diagnostics without origin or through expanded values in %s",
    (mode) => {
      const diagnostic = '"$PIVAN_TASK_SCRATCH/file.py:26:message.log"';
      const text = mode === "input" ? `command > ${diagnostic}` : diagnostic;
      expect(toolLogReferences(text, mode)).toEqual([]);
      const bound = {
        ...origin,
        values: { PIVAN_TASK_SCRATCH: "/tmp/file.py:26:message.log" },
      };
      const expanded =
        mode === "input" ? 'command > "$PIVAN_TASK_SCRATCH"' : '"$PIVAN_TASK_SCRATCH"';
      expect(toolLogReferences(expanded, mode, bound)).toEqual([]);
    },
  );
  it("preserves standalone neighbors and offsets without salvaging diagnostic prefixes", () => {
    const text = 'Saved /tmp/before.jsonl, "/tmp/file.py":26:matched text.log /tmp/after.log;';
    const refs = toolLogReferences(text, "output", origin);
    expect(refs.map((ref) => ref.target)).toEqual(["/tmp/before.jsonl", "/tmp/after.log"]);
    expect(refs.map((ref) => [ref.start, ref.end])).toEqual(
      ["/tmp/before.jsonl", "/tmp/after.log"].map((path) => [
        text.indexOf(path),
        text.indexOf(path) + path.length,
      ]),
    );
    let rebuilt = "",
      offset = 0;
    for (const ref of refs) {
      rebuilt += text.slice(offset, ref.start) + text.slice(ref.start, ref.end);
      offset = ref.end;
    }
    expect(rebuilt + text.slice(offset)).toBe(text);
    expect(
      toolLogReferences(
        'command > /tmp/file.py:26:message.log | tee "build output.log"',
        "input",
        origin,
      ).map((ref) => ref.target),
    ).toEqual(["/workspace/repo/build output.log"]);
    expect(
      toolLogReferences("/tmp/file:abc.log /tmp/dir:26/file.log", "output", origin).map(
        (ref) => ref.target,
      ),
    ).toEqual(["/tmp/file:abc.log", "/tmp/dir:26/file.log"]);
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
      ["/workspace/scratch.noindex/E0005/T1185/test-output.log"],
    ],
    [
      'LOG="${PIVAN_TASK_SCRATCH}/build output.log"; command >> "$LOG"',
      ["/workspace/scratch.noindex/E0005/T1185/build output.log"],
    ],
    ['cd "$PIVAN_SOURCE_WORKTREE" && command 2> errors.out', ["/worktrees/pivan/task/errors.out"]],
    ['command | tee -a "${PIVAN_SOURCE_REPO_1_WORKTREE}/run.log"', ["/worktrees/one/task/run.log"]],
    ["command > /tmp/one.log 2>> /tmp/two.log", ["/tmp/one.log", "/tmp/two.log"]],
    ["command | tee /tmp/out.log 2>&1", ["/tmp/out.log"]],
    [
      'command > "${PIVAN_TASK_SCRATCH:-/unknown}/output.log"',
      ["/workspace/scratch.noindex/E0005/T1185/output.log"],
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
  ])("does not link excluded shell expressions: %s", (text) => {
    expect(toolLogReferences(text, "input", origin)).toEqual([]);
  });
  it.each([
    ["tail -n 65 /tmp/remaining-validation.log", ["/tmp/remaining-validation.log"]],
    [
      'rg --max-columns 180 passed "$PIVAN_TASK_SCRATCH/run.log"',
      ["/workspace/scratch.noindex/E0005/T1185/run.log"],
    ],
    [
      "tail ./validation.log validation.log",
      ["/workspace/repo/validation.log", "/workspace/repo/validation.log"],
    ],
    ['tail "/tmp/a directory/日本語.log"', ["/tmp/a directory/日本語.log"]],
    ["tail /tmp/a\\ directory/run.log", ["/tmp/a directory/run.log"]],
    [
      'LOG="${PIVAN_TASK_SCRATCH}/validation.log"; tail "$LOG"',
      ["/workspace/scratch.noindex/E0005/T1185/validation.log"],
    ],
    [
      'cd "$PIVAN_SOURCE_WORKTREE" && tail ./validation.log',
      ["/worktrees/pivan/task/validation.log"],
    ],
    ['tail "${PIVAN_SOURCE_REPO_1_WORKTREE}/run.log"', ["/worktrees/one/task/run.log"]],
    [
      "tail /tmp/run.log > /tmp/output.txt 2>> /tmp/errors.jsonl",
      ["/tmp/run.log", "/tmp/output.txt", "/tmp/errors.jsonl"],
    ],
    ["command | tee /tmp/run.log /tmp/output.txt", ["/tmp/run.log", "/tmp/output.txt"]],
    ["echo /tmp/run.log", ["/tmp/run.log"]],
  ])("resolves complete ordinary .log operands without changing text: %s", (text, targets) => {
    const refs = toolLogReferences(text, "input", origin);
    expect(refs.map((ref) => ref.target)).toEqual(targets);
    let end = 0;
    for (const ref of refs) {
      expect(ref.start).toBeGreaterThanOrEqual(end);
      expect(text.slice(ref.start, ref.end)).not.toBe("");
      end = ref.end;
    }
    expect(refs.map((ref) => ref.start)).toEqual([...new Set(refs.map((ref) => ref.start))]);
  });
  it.each([
    "tail /tmp/run.txt /tmp/run.py /tmp/run.jsonl /tmp/run.log.gz",
    "tail /tmp/folder.log/ /tmp/.log /tmp/run.log:265:8",
    'tail /tmp/run.log:26:message.log "/tmp/run.log:26:matched text.log"',
    '/tmp/command.log --output=/tmp/run.log "--file=/tmp/run.log"',
    "LOG=/tmp/run.log command OTHER=/tmp/other.log",
    "tail https://example.com/run.log file:/tmp/run.log //host/run.log",
    "tail /tmp/*.log /tmp/a?.log",
    "rg '.* /tmp/run.log' /tmp/run.txt",
    "python -c 'print(\"/tmp/run.log\")'",
    "python -c 'x > /tmp/run.log'",
    "command # tail /tmp/run.log",
    'tail "/tmp/run.log":265',
  ])("does not enroll non-log, non-operand or embedded-program text: %s", (text) => {
    expect(toolLogReferences(text, "input", origin)).toEqual([]);
  });
  it("resolves both reported gh/rg occurrences with exact original offsets", () => {
    const operand = '"${PIVAN_TASK_SCRATCH}/hosted-clippy-repair-1.log"';
    const text =
      `cd "$PIVAN_SOURCE_WORKTREE" && gh run view 37820759569 --job 113461094810 --log-failed > ${operand} 2>&1 && ` +
      `rg -n --max-columns 180 'error|after|clippy|scoped.rs' ${operand} | tail -n 22`;
    const refs = toolLogReferences(text, "input", origin);
    expect(refs.map((ref) => ref.target)).toEqual(
      Array(2).fill(`${origin.values.PIVAN_TASK_SCRATCH}/hosted-clippy-repair-1.log`),
    );
    expect(refs.map((ref) => [ref.start, ref.end])).toEqual(
      [text.indexOf(operand), text.lastIndexOf(operand)].map((start) => [
        start,
        start + operand.length,
      ]),
    );
    expect(refs.map((ref) => text.slice(ref.start, ref.end))).toEqual([operand, operand]);
  });
  it.each(["\n", ";", "&&", "|"])(
    "keeps recorded log bindings independent of CLI names across %s",
    (separator) => {
      const text =
        'some-new-cli --flag > "$PIVAN_TASK_SCRATCH/run.log"' +
        separator +
        'another-new-cli "$PIVAN_TASK_SCRATCH/run.log" "$PIVAN_SOURCE_WORKTREE/second.log"';
      expect(toolLogReferences(text, "input", origin).map((ref) => ref.target)).toEqual([
        `${origin.values.PIVAN_TASK_SCRATCH}/run.log`,
        `${origin.values.PIVAN_TASK_SCRATCH}/run.log`,
        `${origin.values.PIVAN_SOURCE_WORKTREE}/second.log`,
      ]);
    },
  );
  it.each(["\n", ";", "&&"])(
    "retains scratch proof through ordinary tooling separated by %s",
    (separator) => {
      const text =
        'cd "$PIVAN_SOURCE_WORKTREE" && npx prettier --write file.ts > "${PIVAN_TASK_SCRATCH}/format-repair.log" 2>&1' +
        separator +
        'cd "$PIVAN_SOURCE_WORKTREE" && npx eslint file.ts > "$PIVAN_TASK_SCRATCH/lint-repair.log" 2>&1; printf \'lint repair exit=%s\\n\' "$?"; tail -n 14 "${PIVAN_TASK_SCRATCH}/lint-repair.log"';
      const refs = toolLogReferences(text, "input", origin);
      expect(refs.map((ref) => ref.target)).toEqual(
        ["format-repair.log", "lint-repair.log", "lint-repair.log"].map(
          (name) => `${origin.values.PIVAN_TASK_SCRATCH}/${name}`,
        ),
      );
      expect(refs.map((ref) => text.slice(ref.start, ref.end))).toEqual([
        '"${PIVAN_TASK_SCRATCH}/format-repair.log"',
        '"$PIVAN_TASK_SCRATCH/lint-repair.log"',
        '"${PIVAN_TASK_SCRATCH}/lint-repair.log"',
      ]);
      expect(new Set(refs.map((ref) => ref.start)).size).toBe(3);
    },
  );
  it("keeps status assignments independent of scratch proof, including quoted spaces", () => {
    const text =
      'python3 captures.py > "$PIVAN_TASK_SCRATCH/final-captures.log" 2>&1; result=$?; printf \'captures exit=%s\\n\' "$result"; tail -n 12 "$PIVAN_TASK_SCRATCH/final-captures.log"';
    const spaced = { ...origin, values: { PIVAN_TASK_SCRATCH: "/workspace/a directory" } };
    expect(toolLogReferences(text, "input", spaced).map((ref) => ref.target)).toEqual([
      "/workspace/a directory/final-captures.log",
      "/workspace/a directory/final-captures.log",
    ]);
    expect(toolLogReferences(text, "input").map((ref) => ref.target)).toEqual([
      undefined,
      undefined,
    ]);
  });
  it.each([
    "printf -v PIVAN_TASK_SCRATCH /other",
    'printf "-v" PIVAN_TASK_SCRATCH /other',
    '"printf" -v PIVAN_TASK_SCRATCH /other',
    'printf "$UNKNOWN" PIVAN_TASK_SCRATCH /other',
    "printf -vPIVAN_TASK_SCRATCH /other",
    'PIVAN_TASK_SCRATCH="$UNKNOWN"',
    'PIVAN_TASK_SCRATCH="$UNKNOWN"; npx prettier file.ts',
    'PIVAN_TASK_SCRATCH="$UNKNOWN"; some-new-cli; another-new-cli',
    'PIVAN_TASK_SCRATCH="$UNKNOWN"; some-new-cli | another-new-cli',
    "printf '-vPIVAN_TASK_SCRATCH' /other; some-new-cli",
    'OPTION=-v; printf "$OPTION" PIVAN_TASK_SCRATCH /other',
    "printf -v PIVAN_SOURCE_WORKTREE /other; some-new-cli",
  ])("never restores scratch after mutation or unknown context: %s", (prefix) => {
    expect(
      toolLogReferences(`${prefix}; tail "$PIVAN_TASK_SCRATCH/run.log"`, "input", origin).slice(
        -1,
      )[0]?.target,
    ).toBeUndefined();
  });
  it("retains proven aliases and all recorded PIVAN values across ordinary commands", () => {
    const text =
      'LOG="$PIVAN_TASK_SCRATCH/a directory/日本語.log"; some-new-cli "$LOG"; another-new-cli "$LOG"';
    expect(toolLogReferences(text, "input", origin).map((ref) => ref.target)).toEqual(
      Array(2).fill(`${origin.values.PIVAN_TASK_SCRATCH}/a directory/日本語.log`),
    );
    for (const [name, value] of Object.entries(origin.values)) {
      expect(
        toolLogReferences(`some-new-cli; another-new-cli "$${name}/run.log"`, "input", origin)[0]
          .target,
      ).toBe(`${value}/run.log`);
    }
    expect(
      toolLogReferences(
        'LOG=/tmp/old.log; some-new-cli; LOG="$UNKNOWN"; another-new-cli "$LOG"',
        "input",
        origin,
      ),
    ).toEqual([]);
  });
  it("uses a proven reassignment rather than restoring the originating scratch", () => {
    const text =
      'PIVAN_TASK_SCRATCH=/different; python3 captures.py; tail "$PIVAN_TASK_SCRATCH/run.log"';
    expect(toolLogReferences(text, "input", origin).slice(-1)[0]?.target).toBe(
      "/different/run.log",
    );
  });
  it("preserves log values without broadening cwd, alias or non-log destination proof", () => {
    const bound = { ...origin, pathAliases: { "/source-alias": "/physical/original" } };
    expect(
      toolLogReferences(
        'npx eslint file.ts; tail relative.log "$PIVAN_SOURCE_WORKTREE/run.log" /source-alias/run.log',
        "input",
        bound,
      ).map((ref) => ref.target),
    ).toEqual([undefined, "/worktrees/pivan/task/run.log", undefined]);
    expect(
      toolLogReferences(
        'some-new-cli; command > "$PIVAN_TASK_SCRATCH/out.txt" > "$PIVAN_SOURCE_WORKTREE/out.jsonl"',
        "input",
        bound,
      ).map((ref) => ref.target),
    ).toEqual([undefined, undefined]);
    expect(
      toolLogReferences(
        'npx eslint file.ts; command > "$PIVAN_TASK_SCRATCH/out.txt"',
        "input",
        bound,
      )[0].target,
    ).toBe(`${origin.values.PIVAN_TASK_SCRATCH}/out.txt`);
  });
  it("keeps unproven ordinary operands inert and freezes alias/context proof", () => {
    for (const text of [
      "tail relative.log",
      'tail "$PIVAN_TASK_SCRATCH/run.log"',
      'tail "${UNKNOWN:-/tmp}/run.log"',
      'LOG=/tmp/run.log tail "$LOG"',
      'mutator; tail "$PIVAN_TASK_SCRATCH/run.log"',
      "cd /missing; tail relative.log",
      'LOG=/tmp/run.log | command; tail "$LOG"',
      'tail "../run.log"',
    ]) {
      const refs = toolLogReferences(text, "input");
      expect(refs.every((ref) => ref.target === undefined)).toBe(true);
    }
    const bound = { ...origin, pathAliases: { "/source-alias": "/physical/original" } };
    expect(toolLogReferences("tail /source-alias/run.log", "input", bound)[0].target).toBe(
      "/physical/original/run.log",
    );
    expect(
      toolLogReferences("mutator; tail /source-alias/run.log", "input", bound)[0].target,
    ).toBeUndefined();
    expect(
      toolLogReferences('mutator; tail "$PIVAN_TASK_SCRATCH/run.log"', "input", origin)[0].target,
    ).toBe(`${origin.values.PIVAN_TASK_SCRATCH}/run.log`);
    expect(
      toolLogReferences("cd /missing; tail relative.log", "input", origin)[0].target,
    ).toBeUndefined();
    expect(toolLogReferences("tail /tmp/run.log", "input")[0].target).toBe("/tmp/run.log");
  });
  it("retains complete repeated scratch spans while a later streaming operand is partial", () => {
    const prefix = 'python3 captures.py > "$PIVAN_TASK_SCRATCH/run.log"; tail ';
    for (const suffix of ['"$PIVAN_TASK_SCRATCH/run.log', '"$PIVAN_TASK_SCRATCH/run.log"']) {
      expect(
        toolLogReferences(prefix + suffix, "input", origin, true).map((ref) => ref.target),
      ).toEqual([`${origin.values.PIVAN_TASK_SCRATCH}/run.log`]);
    }
    expect(
      toolLogReferences(prefix + '"$PIVAN_TASK_SCRATCH/run.log" ', "input", origin, true).map(
        (ref) => ref.target,
      ),
    ).toEqual(Array(2).fill(`${origin.values.PIVAN_TASK_SCRATCH}/run.log`));
  });
  it("keeps ordinary streaming and scan/reference budgets bounded", () => {
    for (const text of ["tail /tmp/run.log", 'tail "/tmp/run.log', 'tail "$PIVAN_TASK_SCR'])
      expect(toolLogReferences(text, "input", origin, true)).toEqual([]);
    expect(toolLogReferences("tail /tmp/run.log ", "input", origin, true)[0].target).toBe(
      "/tmp/run.log",
    );
    expect(toolLogReferences("tail " + "/tmp/a.log ".repeat(10000), "input", origin)).toHaveLength(
      128,
    );
    expect(
      toolLogReferences("tail " + " ".repeat(65520) + "/tmp/longer.log-more", "input", origin),
    ).toEqual([]);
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
