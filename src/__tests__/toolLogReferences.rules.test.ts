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
      Array(2).fill("/workspace/scratch.noindex/E0005/T1185/build output.log"),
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
    ['LOG=/tmp/out.log\ncommand > "$LOG"', ["/tmp/out.log", "/tmp/out.log"]],
    ['command > "/tmp/while [quoted]*.log"', ["/tmp/while [quoted]*.log"]],
    ["command > '/tmp/$literal.log'", ["/tmp/$literal.log"]],
  ])("resolves redirect and tee destinations of any extension: %s", (text, targets) => {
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
    ["task-ci-wait", "ci-wait-1.progress"],
    ["task-ci-wait", "ci-wait-2.progress"],
    ["task-ci-wait", "ci-wait-1.err"],
    ["task-pr-merge", "checked-merge.stderr"],
  ])("resolves %s and its separate JSON redirect: %s", (command, name) => {
    const labels = [
      '"$PIVAN_TASK_SCRATCH/evidence/result.json"',
      `"$PIVAN_TASK_SCRATCH/evidence/${name}"`,
    ];
    const text = `pivan-harness ${command} > ${labels[0]} 2> ${labels[1]}`;
    expect(
      toolLogReferences(text, "input", origin).map(({ start, end, target }) => [
        text.slice(start, end),
        target,
      ]),
    ).toEqual([
      [labels[0], `${origin.values.PIVAN_TASK_SCRATCH}/evidence/result.json`],
      [labels[1], `${origin.values.PIVAN_TASK_SCRATCH}/evidence/${name}`],
    ]);
  });
  it.each(["command 2>&1", "command < /tmp/input.txt", "command > /dev/null 2>&1"])(
    "leaves descriptors, extensionless and non-scratch inputs plain: %s",
    (text) => {
      expect(toolLogReferences(text, "input", origin)).toEqual([]);
    },
  );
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
      Array(2).fill("/workspace/scratch.noindex/E0005/T1185/validation.log"),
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
    [
      "tail run.PROGRESS /tmp/errors.StDeRr",
      ["/workspace/repo/run.PROGRESS", "/tmp/errors.StDeRr"],
    ],
    ["tail ci-wait-1.err /tmp/errors.ERR", ["/workspace/repo/ci-wait-1.err", "/tmp/errors.ERR"]],
  ])("resolves complete log operands without changing text: %s", (text, targets) => {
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
    "tail /tmp/run.progress.json /tmp/run.stderr.txt /tmp/errors.stderr:42",
    "tail /tmp/errors.err.json /tmp/errors.err.txt",
    "command 2> run.unknownsuffix",
    "tail /tmp/folder.log/ /tmp/.log /tmp/run.log:265:8",
    'tail /tmp/run.log:26:message.log "/tmp/run.log:26:matched text.log"',
    "tail https://example.com/run.log //host/run.log",
    "tail /tmp/*.log /tmp/a?.log",
    'tail "/tmp/run.log":265',
    "tail ../run.log /tmp/../run.log",
  ])("leaves non-log, diagnostic, glob, URL and parent paths plain: %s", (text) => {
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
    ['PIVAN_TASK_SCRATCH="$UNKNOWN"; tail "$PIVAN_TASK_SCRATCH/run.log"', undefined],
    ['DIR=/tmp/old; DIR="$UNKNOWN"; tail "$DIR/run.log"', undefined],
    ['DIR=$(make-path); tail "$DIR/run.log"', undefined],
    ['for DIR in a b; do tail "$DIR/run.log"; done', undefined],
    ['while read -r DIR; do tail "$DIR/run.log"; done', undefined],
    [
      'PIVAN_TASK_SCRATCH=/different; python3 a.py; tail "$PIVAN_TASK_SCRATCH/run.log"',
      "/different/run.log",
    ],
    [
      'printf -v X y; npx eslint a.ts; tail "$PIVAN_TASK_SCRATCH/run.log"',
      `${origin.values.PIVAN_TASK_SCRATCH}/run.log`,
    ],
  ])("uses the last textual value of a variable, or none when underivable: %s", (text, target) => {
    const last = toolLogReferences(text, "input", origin).slice(-1)[0];
    expect(last.target).toBe(target);
    if (!target) expect(last.reason).toMatch(/Can't tell which file/);
  });
  it("keeps every occurrence unresolved after scratch is explicitly overwritten with an unknown value", () => {
    const label = '"$PIVAN_TASK_SCRATCH/run.log"';
    const text = `PIVAN_TASK_SCRATCH="$UNKNOWN"; some-new-cli > ${label}; another-new-cli ${label}`;
    const refs = toolLogReferences(text, "input", origin);
    expect(refs.map(({ start, end, target }) => [text.slice(start, end), target])).toEqual([
      [label, undefined],
      [label, undefined],
    ]);
  });
  it("links the same derivable path wherever it appears", () => {
    const text =
      'LOG="$PIVAN_TASK_SCRATCH/a directory/日本語.log"; some-new-cli "$LOG"; another-new-cli "$LOG"';
    expect(toolLogReferences(text, "input", origin).map((ref) => ref.target)).toEqual(
      Array(3).fill(`${origin.values.PIVAN_TASK_SCRATCH}/a directory/日本語.log`),
    );
    for (const [name, value] of Object.entries(origin.values)) {
      expect(
        toolLogReferences(`some-new-cli; another-new-cli "$${name}/run.log"`, "input", origin)[0]
          .target,
      ).toBe(`${value}/run.log`);
    }
  });
  it("translates recorded aliases and follows cd for relative paths", () => {
    const bound = { ...origin, pathAliases: { "/source-alias": "/physical/original" } };
    expect(
      toolLogReferences(
        'npx eslint file.ts; tail relative.log "$PIVAN_SOURCE_WORKTREE/run.log" /source-alias/run.log',
        "input",
        bound,
      ).map((ref) => ref.target),
    ).toEqual([
      "/workspace/repo/relative.log",
      "/worktrees/pivan/task/run.log",
      "/physical/original/run.log",
    ]);
    expect(toolLogReferences("cd /missing; tail relative.log", "input", origin)[0].target).toBe(
      "/missing/relative.log",
    );
    const unknownCwd = 'cd "$UNKNOWN"; tail relative.log';
    expect(toolLogReferences(unknownCwd, "input", origin)).toEqual([
      {
        start: unknownCwd.indexOf("relative.log"),
        end: unknownCwd.length,
        reason: expect.stringMatching(/Can't tell/),
      },
    ]);
    expect(
      toolLogReferences("cd sub && cd ../other; tail r.log", "input", origin)[0].target,
    ).toBeUndefined();
  });
  it("keeps paths without a recorded origin unresolved unless they are absolute", () => {
    for (const text of [
      "tail relative.log",
      "tail relative.progress",
      'tail "$PIVAN_TASK_SCRATCH/run.stderr"',
      'tail "$PIVAN_TASK_SCRATCH/run.log"',
      'LOG=/tmp/run.log; tail "$LOG/run.log"',
    ]) {
      const refs = toolLogReferences(text, "input");
      expect(refs.slice(-1)[0].target).toBeUndefined();
    }
    expect(toolLogReferences("tail /tmp/run.log", "input")[0].target).toBe("/tmp/run.log");
    expect(toolLogReferences('command > "$PIVAN_TASK_SCRATCH/out"', "input")).toEqual([]);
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
    'command > "$SECRET/out.txt"',
    'command > "${UNKNOWN:-$SECRET}/out.txt"',
    "command > *.out",
  ])("leaves underivable non-log paths plain: %s", (text) => {
    expect(toolLogReferences(text, "input", origin).every((ref) => !ref.target)).toBe(true);
  });
  it("resolves default expansions and expands spaced values inside quotes and unquoted", () => {
    expect(
      toolLogReferences("command > '$PIVAN_TASK_SCRATCH/out.txt'", "input", origin)[0].target,
    ).toBe(`${origin.values.PIVAN_TASK_SCRATCH}/out.txt`);
    expect(
      toolLogReferences('command > "${UNKNOWN:-/tmp/out}.log"', "input", origin)[0].target,
    ).toBe("/tmp/out.log");
    const spaces = { ...origin, values: { PIVAN_TASK_SCRATCH: "/workspace/a directory" } };
    expect(
      toolLogReferences("command > $PIVAN_TASK_SCRATCH/out.log", "input", spaces)[0].target,
    ).toBe("/workspace/a directory/out.log");
    expect(
      toolLogReferences('LOG=$PIVAN_TASK_SCRATCH/out.log; command > "$LOG"', "input", spaces).slice(
        -1,
      )[0].target,
    ).toBe("/workspace/a directory/out.log");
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
      'command 2> "/tmp/part.progress',
      'command 2> "/tmp/part.stderr"',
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
describe("tolerant per-path recognition of measured shapes", () => {
  const S = "/workspace/scratch.noindex/E0005/T1185";
  const task = "/workspace/epics/E0005-pivan/T1185-task";
  const scratchOrigin: ToolLogOrigin = {
    ...origin,
    cwd: "/workspace",
    values: { ...origin.values, PIVAN_TASK_SCRATCH: S, PIVAN_TASK_PATH: task },
    pathAliases: { [`${S}/source-worktree`]: "/worktrees/pivan/task" },
  };
  const linked = (text: string, mode: "input" | "output" = "input") =>
    toolLogReferences(text, mode, scratchOrigin).map((ref) => [
      text.slice(ref.start, ref.end),
      ref.target,
    ]);
  it.each([
    [
      "heredoc",
      'cat > "$PIVAN_TASK_SCRATCH/a.json" <<EOF\n{"log": "$PIVAN_TASK_SCRATCH/a.log"}\nEOF',
    ],
    ["command substitution", 'n=$(wc -l < "$PIVAN_TASK_SCRATCH/a.log")'],
    ["group", '{ build; test; } > "$PIVAN_TASK_SCRATCH/a.log" 2>&1'],
    ["subshell", '(cd "$PIVAN_SOURCE_WORKTREE" && build) > "$PIVAN_TASK_SCRATCH/a.log"'],
    ["or-list", 'build > "$PIVAN_TASK_SCRATCH/a.log" || tail "$PIVAN_TASK_SCRATCH/a.log"'],
    ["export", 'export LOG="$PIVAN_TASK_SCRATCH/a.log"; build > "$LOG"'],
    ["dot", '. ./env.sh; build > "$PIVAN_TASK_SCRATCH/a.log"'],
    ["if", 'if build > "$PIVAN_TASK_SCRATCH/a.log"; then tail "$PIVAN_TASK_SCRATCH/a.log"; fi'],
    ["for", 'for i in 1 2; do build >> "$PIVAN_TASK_SCRATCH/a.log"; done'],
    ["bare cd", 'cd "$PIVAN_SOURCE_WORKTREE"\nbuild > "$PIVAN_TASK_SCRATCH/a.log"'],
    ["background", 'serve > "$PIVAN_TASK_SCRATCH/a.log" 2>&1 &'],
    ["negation", '! grep -q error "$PIVAN_TASK_SCRATCH/a.log"'],
  ])("links scratch logs despite a %s", (_shape, text) => {
    const refs = linked(text).filter(([label]) => label?.includes("a.log"));
    expect(refs.length).toBeGreaterThan(0);
    for (const [, target] of refs) expect(target).toBe(`${S}/a.log`);
  });
  it.each([
    ["redirect target", 'cmd > "$PIVAN_TASK_SCRATCH/a.log"', '"$PIVAN_TASK_SCRATCH/a.log"'],
    ["operand", "tail -n 5 $PIVAN_TASK_SCRATCH/a.log", "$PIVAN_TASK_SCRATCH/a.log"],
    [
      "word inside program text",
      "python3 -c \"open('$PIVAN_TASK_SCRATCH/a.log')\"",
      "'$PIVAN_TASK_SCRATCH/a.log'",
    ],
    ["assignment value", 'LOG="$PIVAN_TASK_SCRATCH/a.log"', '"$PIVAN_TASK_SCRATCH/a.log"'],
    ["option value", 'cmd --log-file "$PIVAN_TASK_SCRATCH/a.log"', '"$PIVAN_TASK_SCRATCH/a.log"'],
    ["quoted variable prefix", '"$PIVAN_TASK_SCRATCH"/a.log', '"$PIVAN_TASK_SCRATCH"/a.log'],
    [
      "default expansion",
      '"${PIVAN_TASK_SCRATCH:-/tmp}/a.log"',
      '"${PIVAN_TASK_SCRATCH:-/tmp}/a.log"',
    ],
    [
      "required expansion",
      '"${PIVAN_TASK_SCRATCH:?unset}/a.log"',
      '"${PIVAN_TASK_SCRATCH:?unset}/a.log"',
    ],
    [
      "relative to recorded cwd",
      "tail scratch.noindex/E0005/T1185/a.log",
      "scratch.noindex/E0005/T1185/a.log",
    ],
  ])("links a %s", (_position, text, label) => {
    expect(linked(text)).toContainEqual([label, `${S}/a.log`]);
  });
  it("links a bare variable whose value is a file path", () => {
    expect(linked('L="$PIVAN_TASK_SCRATCH/a.log"; build > "$L"; tail "$L"')).toEqual(
      Array(3).fill([expect.any(String), `${S}/a.log`]),
    );
  });
  it.each([
    ["", S],
    [" --create", S],
    [" --category evidence --create", `${S}/evidence`],
    [" --category disposable", `${S}/disposable`],
  ])("derives the task-scratch idiom%s", (options, folder) => {
    const text = `D=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH"${options}); cmd > "$D/a.log"`;
    expect(linked(text).slice(-1)).toEqual([['"$D/a.log"', `${folder}/a.log`]]);
  });
  it.each([
    'D=$(pivan-harness task-scratch path /workspace/epics/E0005-pivan/T9999-other); cmd > "$D/a.log"',
    'D=$(pivan-harness task-scratch hygiene "$PIVAN_TASK_PATH"); cmd > "$D/a.log"',
    'D=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category other); cmd > "$D/a.log"',
    'D=$(mktemp -d); cmd > "$D/a.log"',
  ])("leaves other command results unresolved: %s", (text) => {
    expect(toolLogReferences(text, "input", scratchOrigin).slice(-1)[0]).toEqual({
      start: text.lastIndexOf('"$D/a.log"'),
      end: text.length,
      reason: expect.stringMatching(/Can't tell/),
    });
  });
  it("links any scratch file type but not source checkout files reached through scratch", () => {
    expect(
      linked(
        'python3 a.py "$PIVAN_TASK_SCRATCH/shot.png" "$PIVAN_TASK_SCRATCH/evidence/r.json" ' +
          '"$PIVAN_TASK_SCRATCH/source-worktree/src/a.ts" "$PIVAN_TASK_SCRATCH/source-worktrees/pivan/b.ts" ' +
          '"$PIVAN_TASK_SCRATCH/source-allocations/x/c.ts" /tmp/outside.json',
      ),
    ).toEqual([
      ['"$PIVAN_TASK_SCRATCH/shot.png"', `${S}/shot.png`],
      ['"$PIVAN_TASK_SCRATCH/evidence/r.json"', `${S}/evidence/r.json`],
    ]);
    expect(linked('cmd > "$PIVAN_TASK_SCRATCH/source-worktree/out.txt"')).toEqual([
      ['"$PIVAN_TASK_SCRATCH/source-worktree/out.txt"', "/worktrees/pivan/task/out.txt"],
    ]);
  });
  it("keeps .log links anywhere and redirect or tee links of any extension", () => {
    expect(linked("tail /var/tmp/app.log; cmd > /var/tmp/a.txt | tee /var/tmp/b.json")).toEqual([
      ["/var/tmp/app.log", "/var/tmp/app.log"],
      ["/var/tmp/a.txt", "/var/tmp/a.txt"],
      ["/var/tmp/b.json", "/var/tmp/b.json"],
    ]);
  });
  it.each([
    ["after =", `exit=0 log=${S}/a.log`, `${S}/a.log`],
    ["in a comma list", `logs: ${S}/a.log,${S}/b.log`, `${S}/a.log`],
    ["before :text", `${S}/a.log:Local smoke evidence: {"ok": true}`, `${S}/a.log`],
    ["in backticks", "Evidence: `" + `${S}/a.log` + "`.", `${S}/a.log`],
    ["as a workspace-relative scratch path", "?? scratch.noindex/E0005/T1185/a.log", `${S}/a.log`],
    ["inside JSON", `{"log": "${S}/a.log", "n": 1}`, `${S}/a.log`],
  ])("links printed output %s, ending at the extension", (_shape, text, target) => {
    const refs = toolLogReferences(text, "output", scratchOrigin);
    expect(refs[0].target).toBe(target);
    expect(text.slice(refs[0].start, refs[0].end)).toMatch(/a\.log["']?$/);
  });
  it("separates printed comma lists and keeps a.log.exit as its own extension", () => {
    expect(
      toolLogReferences(`${S}/a.log,${S}/b.log ${S}/c.log.exit`, "output", scratchOrigin).map(
        (ref) => ref.target,
      ),
    ).toEqual([`${S}/a.log`, `${S}/b.log`, `${S}/c.log.exit`]);
  });
});
