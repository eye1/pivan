// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import guard from "../piExtensions/pivanToolBoundaryGuard";
const parserRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../node_modules");
const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(delegated = true) {
  const root = mkdtempSync(join(tmpdir(), "pivan-modes-"));
  roots.push(root);
  const workspace = join(root, "workspace");
  mkdirSync(workspace);
  mkdirSync(join(root, "home"));
  vi.stubEnv("HOME", join(root, "home"));
  const config = join(root, "guard.json");
  vi.stubEnv("PIVAN_WORKSPACE_ROOT", workspace);
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", config);
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", parserRoot);
  type Handler = Parameters<Parameters<typeof guard>[0]["on"]>[1];
  let hook!: Handler;
  const entries: unknown[] = [];
  const reporting = { fail: false };
  const beforeSpawn = guard(
    {
      on: (event, handler) => {
        if (event === "tool_call") hook = handler as Handler;
      },
      appendEntry: (_type, data) => {
        if (reporting.fail) throw new Error("authored recording failure");
        entries.push(data);
      },
    },
    delegated,
  );
  const publish = (mode: string, enabled = true) =>
    writeFileSync(config, JSON.stringify({ schemaVersion: 1, enabled, mode }));
  const evaluate = (toolName: string, input: unknown) =>
    hook({ toolName, input }, { cwd: workspace });
  const spawn = (command: string) =>
    beforeSpawn(
      { command, cwd: workspace, env: { PATH: "/usr/bin:/bin" } },
      { shellPath: "/bin/bash", userCommand: command },
    );
  return { root, workspace, config, publish, evaluate, spawn, entries, reporting };
}
it("keeps baseline unchanged, shadow advisory, and strict unknown/error denied", async () => {
  const f = fixture();
  f.publish("baseline");
  expect(f.evaluate("bash", { command: "unrecognized-program" })).toBeUndefined();
  await expect(f.spawn("unrecognized-program")).resolves.toBeUndefined();
  f.publish("shadow");
  await expect(f.spawn("unrecognized-program")).resolves.toBeUndefined();
  expect(f.entries).toHaveLength(1);
  f.publish("strict");
  await expect(f.spawn("pwd -P")).resolves.toBeUndefined();
  await expect(f.spawn("unrecognized-program")).rejects.toThrow("Pivan strict tool boundary");
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", join(f.root, "missing"));
  await expect(f.spawn("pwd -P")).rejects.toThrow("parser-unavailable");
  writeFileSync(f.config, "{");
  await expect(f.spawn("pwd -P")).rejects.toThrow("config-unavailable");
  f.publish("baseline");
  await expect(f.spawn("unrecognized-program")).resolves.toBeUndefined();
});
it("T0214 legacy corrections never authorize strict unknown commands or executables", async () => {
  const f = fixture();
  const bundled = join(
    f.root,
    "home/Library/Application Support/com.pivan.app/harness-skills/generation/.agents/skills",
  );
  mkdirSync(join(bundled, "rh-task"), { recursive: true });
  writeFileSync(join(bundled, "rh-task/task-state.md"), "# owned fixture\n");
  vi.stubEnv("PIVAN_BUILTIN_SKILLS_ROOT", bundled);
  const trace = `pivan-harness trace append '${f.workspace}/epics/E0001-demo/T0214-repair/trace.md' --note 'Took ~100ms' --bullet '~2m.'`;
  const read = `rg -n -- '^#' '${bundled}/rh-task/task-state.md'`;
  const stdinTrace = `pivan-harness trace append '${f.workspace}/epics/E0001-demo/T0219-repair/trace.md' --stdin <<'TRACE_BODY'\n- Reviewed inputs (~247 MB); literal data.\nTRACE_BODY`;
  for (const command of [trace, read, stdinTrace]) {
    f.publish("baseline");
    expect(f.evaluate("bash", { command })).toBeUndefined();
    await expect(f.spawn(command)).resolves.toBeUndefined();
    f.publish("shadow");
    await expect(f.spawn(command)).resolves.toBeUndefined();
    f.publish("strict");
    expect(f.evaluate("bash", { command })).toBeUndefined();
    await expect(f.spawn(command)).rejects.toThrow(/Pivan strict tool boundary: (?!legacy-denial)/);
  }
  expect(f.entries).toHaveLength(3);
});

it("a shadow recording error stops comparison only and cannot change baseline enforcement", async () => {
  const f = fixture();
  f.publish("shadow");
  f.reporting.fail = true;
  await expect(f.spawn("pwd -P")).resolves.toBeUndefined();
  expect(f.evaluate("write", { path: join(f.workspace, "safe"), content: "safe" })).toBeUndefined();
  expect(f.evaluate("read", { path: "/Users" })).toMatchObject({ block: true });
  expect(f.entries).toHaveLength(0);
});

it("never defers strict Bash to an unavailable delegate, and preserves explicit off", async () => {
  const f = fixture(false);
  f.publish("strict");
  expect(f.evaluate("bash", { command: "pwd" })).toMatchObject({
    block: true,
    reason: expect.stringContaining("adapter-unavailable"),
  });
  f.publish("strict", false);
  expect(f.evaluate("read", { path: "/Users" })).toBeUndefined();
  await expect(f.spawn("unrecognized-program")).resolves.toBeUndefined();
  f.publish("invalid-mode", false);
  expect(f.evaluate("write", { path: join(f.workspace, "safe"), content: "safe" })).toMatchObject({
    block: true,
  });
});
it("keeps legacy blocks when shadow canonical checks permit data-only content", () => {
  const f = fixture();
  f.publish("shadow");
  expect(f.evaluate("write", { path: join(f.workspace, "safe"), content: "/Users" })).toMatchObject(
    { block: true },
  );
  expect(JSON.stringify(f.entries)).toContain("block:permitted:structured-path");
  f.publish("strict");
  expect(f.evaluate("write", { path: join(f.workspace, "safe"), content: "/Users" })).toMatchObject(
    { block: true },
  );
});
it("strict checks path fields, not content, and follows actual structured-tool normalization", () => {
  const f = fixture();
  f.publish("strict");
  expect(
    f.evaluate("write", { path: join(f.workspace, "safe"), content: "printf $(not shell input)" }),
  ).toBeUndefined();
  expect(
    f.evaluate("write", { path: "file:///outside/not-opened", content: "safe" }),
  ).toMatchObject({ block: true });
  const deeper = join(f.workspace, "deep/deeper");
  mkdirSync(deeper, { recursive: true });
  symlinkSync(deeper, join(f.workspace, "link"));
  // Kernel physical lookup would remain scoped; Pi's lexical collapse escapes.
  expect(f.evaluate("write", { path: "link/../../outside", content: "safe" })).toMatchObject({
    block: true,
  });
  const actual = join(f.workspace, "a b");
  expect(f.evaluate("write", { path: "@a\u202fb", content: "safe" })).toBeUndefined();
  expect(f.evaluate("write", { path: actual, content: "safe" })).toBeUndefined();
  expect(f.evaluate("custom-tool", { content: "unknown schema" })).toMatchObject({ block: true });
});
it("T0214 bundled preflight never overrides strict canonical symlink checks", async () => {
  const f = fixture();
  const bundled = join(
    f.root,
    "home/Library/Application Support/com.pivan.app/harness-skills/generation/.agents/skills",
  );
  mkdirSync(join(bundled, "rh-task"), { recursive: true });
  const privacy = join(f.root, "home/Library/Messages");
  mkdirSync(privacy, { recursive: true });
  const outside = join(privacy, "owned-fixture.md");
  writeFileSync(outside, "never opened by a tool\n");
  const helper = join(bundled, "rh-task/task-state.md");
  symlinkSync(outside, helper);
  vi.stubEnv("PIVAN_BUILTIN_SKILLS_ROOT", bundled);
  f.publish("strict");
  const command = `grep -n -- '^#' '${helper}'`;
  expect(f.evaluate("bash", { command })).toBeUndefined();
  await expect(f.spawn(command)).rejects.toThrow(/forbidden/);
});

it("caps shadow samples and disables only comparison when parser loading fails", async () => {
  const f = fixture();
  f.publish("shadow");
  for (let i = 0; i < 505; i++)
    f.evaluate("write", { path: join(f.workspace, "safe"), content: "safe" });
  expect(f.entries).toHaveLength(500);
  expect(f.entries[499]).toMatchObject({ sampleCount: 500 });
  const other = fixture();
  other.publish("shadow");
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", join(other.root, "missing"));
  await expect(other.spawn("pwd")).resolves.toBeUndefined();
  await expect(other.spawn("pwd")).resolves.toBeUndefined();
  expect(other.entries).toHaveLength(1);
});
