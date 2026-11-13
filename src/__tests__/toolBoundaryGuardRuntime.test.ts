// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import guard from "../piExtensions/pivanToolBoundaryGuard";

type Handler = Parameters<Parameters<typeof guard>[0]["on"]>[1];
const directories: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function session() {
  let handler!: Handler;
  let warming!: () => { action: "stop" } | undefined;
  guard({
    on: (event, callback) => {
      if (event === "tool_call") handler = callback as Handler;
      else warming = callback as typeof warming;
    },
  });
  const notify = vi.fn();
  return {
    notify,
    warming: () => warming(),
    // Inert event only: never execute the filesystem tool.
    evaluate: (
      event = { toolName: "read", input: { path: "/Users" } } as {
        toolName: string;
        input: unknown;
      },
    ) => handler(event, { cwd: "/workspace", ui: { notify } }),
  };
}

function config() {
  const directory = mkdtempSync(join(tmpdir(), "pivan-guard-test-"));
  directories.push(directory);
  const path = join(directory, "config.json");
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", path);
  return (contents: string) => {
    writeFileSync(`${path}.next`, contents);
    renameSync(`${path}.next`, path);
  };
}

describe("registered live guard", () => {
  it.each([
    [
      "scoped slash pattern",
      `rg -n -- 'str(PACKAGE / "cli.py")' '/fixture/workspace/tests/one.py'`,
      false,
    ],
    [
      "grep slash pattern",
      `grep -n -e 'str(PACKAGE / "cli.py")' '/fixture/workspace/tests/one.py'`,
      false,
    ],
    ["actual root operand", `rg -n -- 'str(PACKAGE / "cli.py")' /`, true],
    [
      "adjacent root command",
      `rg -n -- 'str(PACKAGE / "cli.py")' '/fixture/workspace/tests/one.py'; ls /`,
      true,
    ],
    [
      "static duration",
      `pivan-harness trace append '/fixture/workspace/epics/E0005-pivan/T1379-tool-boundary-scoped-search-trace-data/trace.md' --bullet 'Focused check took ~39s; no source changes.'`,
      false,
    ],
    [
      "double quoted duration",
      `pivan-harness trace append '/fixture/workspace/epics/E0005-pivan/T1379-tool-boundary-scoped-search-trace-data/trace.md' --bullet "Focused check took ~0.25ms."`,
      false,
    ],
    [
      "duration with privacy evidence",
      `pivan-harness trace append '/fixture/workspace/epics/E0005-pivan/T1379-tool-boundary-scoped-search-trace-data/trace.md' --bullet '~39s /Users/fixture/Library/Messages'`,
      true,
    ],
    [
      "duration slash suffix",
      `pivan-harness trace append '/fixture/workspace/epics/E0005-pivan/T1379-tool-boundary-scoped-search-trace-data/trace.md' --bullet '~39s/child'`,
      true,
    ],
  ])("inert Bash tool-call smoke: %s", (_scenario, command, blocked) => {
    vi.stubEnv("HOME", "/Users/fixture");
    vi.stubEnv("PIVAN_WORKSPACE_ROOT", "/fixture/workspace");
    config()('{"schemaVersion":1,"enabled":true}');
    const live = session();
    const result = live.evaluate({ toolName: "bash", input: { command } });
    if (blocked) {
      expect(result).toMatchObject({
        block: true,
        reason: expect.stringContaining("Pivan tool boundary"),
      });
      expect(live.notify).toHaveBeenCalledWith(expect.stringContaining("blocked bash"), "warning");
    } else {
      expect(result).toBeUndefined();
      expect(live.notify).not.toHaveBeenCalled();
    }
  });

  it("uses only verified native trace context and preserves registered denials", () => {
    const publish = config();
    publish('{"schemaVersion":1,"enabled":true}');
    const directory = mkdtempSync(join(tmpdir(), "pivan-trace-context-"));
    directories.push(directory);
    const startup = join(directory, "startup.sh");
    const manifest = join(directory, "manifest.json");
    const taskPath = "/fixture/workspace/epics/E0001-harness-improvements/T0214-boundary-repair";
    const bytes = `export PIVAN_TASK_PATH='${taskPath}'\n`;
    writeFileSync(startup, bytes);
    writeFileSync(
      manifest,
      JSON.stringify({
        schemaVersion: 1,
        kind: "pivan-bash-startup-v1",
        startupPath: startup,
        startupSha256: createHash("sha256").update(bytes).digest("hex"),
        pathPrepend: directory,
        pythonBin: "/usr/bin",
        literals: { PIVAN_TASK_PATH: taskPath },
      }),
    );
    vi.stubEnv("HOME", "/Users/fixture");
    vi.stubEnv("PIVAN_WORKSPACE_ROOT", "/fixture/workspace");
    vi.stubEnv("BASH_ENV", startup);
    vi.stubEnv("PATH", "/usr/bin:/bin");
    vi.stubEnv("PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT", manifest);
    const bundled =
      "/Users/fixture/Library/Application Support/com.pivan.app/harness-skills/generation/.agents/skills";
    vi.stubEnv("PIVAN_BUILTIN_SKILLS_ROOT", bundled);
    const trace = `node '/fixture/capture.mjs' > '/fixture/output.json'\npivan-harness trace append "\${PIVAN_TASK_PATH}/trace.md" --note 'Timing' --bullet 'Took ~100ms.'`;
    const read = `rg -n -- '^## ' '${bundled}/rh-task/task-state.md'`;
    const live = session();
    const evaluate = (command: string) => live.evaluate({ toolName: "bash", input: { command } });
    expect(evaluate(trace)).toBeUndefined();
    expect(evaluate(read)).toBeUndefined();
    // T0219: inert literal stdin body, standalone and in the adjacent batch.
    const stdinTrace = `pivan-harness trace append "\${PIVAN_TASK_PATH}/trace.md" --stdin <<'TRACE_BODY'\n- Reviewed inputs (~247 MB); literal data.\nTRACE_BODY`;
    const stdinBatch = `${stdinTrace}\ncd '/fixture/workspace' && true > '/fixture/output.log' 2>&1; printf 'exit=%s\\n' "$?"`;
    expect(evaluate(stdinTrace)).toBeUndefined();
    expect(evaluate(stdinBatch)).toBeUndefined();
    expect(live.notify).not.toHaveBeenCalled();
    expect(evaluate(`${stdinBatch}\nls /Users`)).toMatchObject({ block: true });
    expect(evaluate(`ls /Users\n${stdinTrace}`)).toMatchObject({ block: true });
    expect(evaluate(stdinTrace.replace("<<'TRACE_BODY'", "<<TRACE_BODY"))).toMatchObject({
      block: true,
    });
    expect(evaluate(`${trace}; ls /Users`)).toMatchObject({ block: true });
    expect(evaluate(`${read}; rm '${bundled}/rh-task/task-state.md'`)).toMatchObject({
      block: true,
    });
    // Same task spelling in ambient environment cannot substitute for native proof.
    vi.stubEnv("PIVAN_TASK_PATH", taskPath);
    vi.stubEnv("PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT", undefined);
    expect(evaluate(trace)).toMatchObject({ block: true });
    expect(evaluate(stdinTrace)).toMatchObject({ block: true });
    vi.stubEnv("PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT", manifest);
    writeFileSync(startup, `${bytes}# changed\n`);
    expect(evaluate(trace)).toMatchObject({ block: true });
    expect(evaluate(stdinTrace)).toMatchObject({ block: true });
    publish('{"schemaVersion":1,"enabled":false}');
    expect(evaluate(trace)).toBeUndefined();
  });

  it.each([undefined, "", "null", "{}", '{"cacheWarming":"off"}', '{"cacheWarming":true}'])(
    "prevents implicit paid cache warming with global settings %s",
    (contents) => {
      const directory = mkdtempSync(join(tmpdir(), "pivan-warming-test-"));
      directories.push(directory);
      vi.stubEnv("PI_CODING_AGENT_DIR", directory);
      if (contents !== undefined) writeFileSync(join(directory, "settings.json"), contents);
      config()('{"schemaVersion":1,"enabled":false}');
      expect(session().warming()).toEqual({ action: "stop" });
    },
  );

  it.each(["streaming", "idle"])("preserves explicit %s without rewriting settings", (mode) => {
    const directory = mkdtempSync(join(tmpdir(), "pivan-warming-test-"));
    directories.push(directory);
    vi.stubEnv("PI_CODING_AGENT_DIR", directory);
    const path = join(directory, "settings.json");
    const contents = JSON.stringify({ cacheWarming: mode, defaultModel: "saved-model" });
    writeFileSync(path, contents);
    const live = session();
    expect(live.warming()).toBeUndefined();
    expect(readFileSync(path, "utf8")).toBe(contents);
    writeFileSync(path, "{}");
    expect(live.warming()).toEqual({ action: "stop" });
  });

  it("reads only the originating child config on every next call, independent of other children", () => {
    const publishA = config();
    const pathA = process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG!;
    publishA('{"schemaVersion":1,"enabled":true}');
    const a = session();
    const publishB = config();
    const pathB = process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG!;
    publishB('{"schemaVersion":1,"enabled":true}');
    const b = session();
    // These inert invocations simulate distinct child environment bindings. Native
    // fixtures separately prove actual spawn paths/defaults; no tool is executed.
    for (const enabled of [false, true, false]) {
      publishA(JSON.stringify({ schemaVersion: 1, enabled }));
      vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", pathA);
      a.notify.mockClear();
      if (enabled) expect(a.evaluate()).toMatchObject({ block: true });
      else expect(a.evaluate()).toBeUndefined();
      expect(a.notify.mock.calls.length).toBe(enabled ? 1 : 0);
      vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", pathB);
      expect(b.evaluate()).toMatchObject({ block: true });
    }
    const publishResumed = config();
    publishResumed('{"schemaVersion":1,"enabled":true}');
    expect(session().evaluate()).toMatchObject({ block: true });
  });

  it.each([
    "",
    "null",
    "false",
    "{}",
    '{"enabled":false}',
    '{"schemaVersion":2,"enabled":false}',
    '{"schemaVersion":1,"enabled":"false"}',
    '{"schemaVersion":1,"enabled":0}',
  ])("fails protected on invalid config %s", (value) => {
    config()(value);
    expect(session().evaluate()).toMatchObject({ block: true });
  });

  it("fails protected with missing config or absent launch path", () => {
    config();
    expect(session().evaluate()).toMatchObject({ block: true });
    vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", undefined);
    expect(session().evaluate()).toMatchObject({ block: true });
  });
});
