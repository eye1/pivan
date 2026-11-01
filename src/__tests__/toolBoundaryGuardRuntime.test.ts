// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
