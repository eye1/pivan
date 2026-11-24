// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
    evaluate: () =>
      handler(
        { toolName: "read", input: { path: "/Users/synthetic/Documents/x" } },
        { cwd: "/workspace", ui: { notify } },
      ),
  };
}
function config() {
  const directory = mkdtempSync(join(tmpdir(), "pivan-guard-test-"));
  directories.push(directory);
  const path = join(directory, "config.json");
  vi.stubEnv("HOME", "/Users/synthetic");
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", path);
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", resolve("node_modules"));
  return (contents: string) => {
    writeFileSync(`${path}.next`, contents);
    renameSync(`${path}.next`, path);
  };
}
describe("registered live controls, independent of deny-only path policy", () => {
  it.each([undefined, "", "null", "{}", '{"cacheWarming":"off"}', '{"cacheWarming":true}'])(
    "prevents implicit paid warming with %s",
    (contents) => {
      const directory = mkdtempSync(join(tmpdir(), "pivan-warming-"));
      directories.push(directory);
      vi.stubEnv("PI_CODING_AGENT_DIR", directory);
      if (contents !== undefined) writeFileSync(join(directory, "settings.json"), contents);
      config()('{"schemaVersion":1,"enabled":false}');
      expect(session().warming()).toEqual({ action: "stop" });
    },
  );
  it.each(["streaming", "idle"])("preserves explicit %s without rewriting settings", (mode) => {
    const directory = mkdtempSync(join(tmpdir(), "pivan-warming-"));
    directories.push(directory);
    vi.stubEnv("PI_CODING_AGENT_DIR", directory);
    const path = join(directory, "settings.json"),
      contents = JSON.stringify({ cacheWarming: mode, defaultModel: "saved" });
    writeFileSync(path, contents);
    const live = session();
    expect(live.warming()).toBeUndefined();
    expect(readFileSync(path, "utf8")).toBe(contents);
    writeFileSync(path, "{}");
    expect(live.warming()).toEqual({ action: "stop" });
  });
  it("reads the originating config on every next call and resets new/Resumed sessions", async () => {
    const publishA = config(),
      pathA = process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG!;
    publishA('{"schemaVersion":1,"enabled":true}');
    const a = session();
    const publishB = config(),
      pathB = process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG!;
    publishB('{"schemaVersion":1,"enabled":true}');
    const b = session();
    for (const enabled of [false, true, false]) {
      publishA(JSON.stringify({ schemaVersion: 1, enabled }));
      vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", pathA);
      a.notify.mockClear();
      if (enabled) expect(await a.evaluate()).toMatchObject({ block: true });
      else expect(await a.evaluate()).toBeUndefined();
      expect(a.notify.mock.calls.length).toBe(enabled ? 1 : 0);
      vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", pathB);
      expect(await b.evaluate()).toMatchObject({ block: true });
    }
    config()('{"schemaVersion":1,"enabled":true}');
    expect(await session().evaluate()).toMatchObject({ block: true });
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
    '{"schemaVersion":1,"enabled":false,"mode":"invalid"}',
  ])("fails protected with invalid config %s", async (value) => {
    config()(value);
    expect(await session().evaluate()).toMatchObject({ block: true });
  });
  it("fails protected with missing config or absent launch path", async () => {
    config();
    expect(await session().evaluate()).toMatchObject({ block: true });
    vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", undefined);
    expect(await session().evaluate()).toMatchObject({ block: true });
  });
});
