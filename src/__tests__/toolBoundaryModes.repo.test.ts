// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import guard from "../piExtensions/pivanToolBoundaryGuard";
import { pinShellParserClock } from "./factories/shellParserClock";

beforeEach(pinShellParserClock);

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(delegated = true) {
  const root = mkdtempSync(join(tmpdir(), "pivan-modes-"));
  roots.push(root);
  const workspace = join(root, "workspace"),
    home = join(root, "home");
  mkdirSync(workspace);
  mkdirSync(home);
  vi.stubEnv("HOME", home);
  const config = join(root, "guard.json");
  vi.stubEnv("PIVAN_WORKSPACE_ROOT", workspace);
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", config);
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", resolve("node_modules"));
  type Handler = Parameters<Parameters<typeof guard>[0]["on"]>[1];
  let hook!: Handler;
  const entries: unknown[] = [],
    reporting = { fail: false };
  const beforeSpawn = guard(
    {
      on: (event, handler) => {
        if (event === "tool_call") hook = handler;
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
  const spawn = (command: string, cwd = workspace) =>
    beforeSpawn(
      { command, cwd, env: { PATH: "/usr/bin:/bin" } },
      { shellPath: "/bin/bash", userCommand: command },
    );
  return { root, workspace, home, config, publish, evaluate, spawn, entries, reporting };
}
it("baseline is deny-only; shadow advisory; strict unknown/error denied without downgrade", async () => {
  const f = fixture();
  f.publish("baseline");
  expect(await f.evaluate("bash", { command: "unrecognized-program" })).toBeUndefined();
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
it("structural trace/guidance admission is not strict execution permission", async () => {
  const f = fixture();
  const bundled = join(
    f.home,
    "Library/Application Support/com.pivan.app/harness-skills/g/.agents/skills",
  );
  mkdirSync(join(bundled, "task"), { recursive: true });
  writeFileSync(join(bundled, "task/task-state.md"), "# owned fixture\n");
  vi.stubEnv("PIVAN_BUILTIN_SKILLS_ROOT", bundled);
  for (const command of [
    `pivan-harness trace append '${f.workspace}/trace.md' --note 'Took ~100ms ~/Documents'`,
    `rg -n -- '^#' '${bundled}/task/task-state.md'`,
    `pivan-harness trace append '${f.workspace}/trace.md' --stdin <<'BODY'\n~247 MB ~/Documents\nBODY`,
  ]) {
    f.publish("baseline");
    expect(await f.evaluate("bash", { command })).toBeUndefined();
    await expect(f.spawn(command)).resolves.toBeUndefined();
    f.publish("shadow");
    await expect(f.spawn(command)).resolves.toBeUndefined();
    f.publish("strict");
    expect(await f.evaluate("bash", { command })).toBeUndefined();
    await expect(f.spawn(command)).rejects.toThrow("Pivan strict tool boundary");
  }
  expect(f.entries).toHaveLength(3);
});
it("shadow recording failure cannot disable protection", async () => {
  const f = fixture();
  f.publish("shadow");
  f.reporting.fail = true;
  await expect(f.spawn("pwd -P")).resolves.toBeUndefined();
  expect(
    await f.evaluate("write", { path: join(f.workspace, "safe"), content: "safe" }),
  ).toBeUndefined();
  expect(await f.evaluate("read", { path: join(f.home, "Documents/x") })).toMatchObject({
    block: true,
  });
  expect(f.entries).toHaveLength(0);
});
it("unavailable delegate refuses strict; explicit off remains independent and invalid mode fails protected", async () => {
  const f = fixture(false);
  f.publish("strict");
  expect(await f.evaluate("bash", { command: "pwd" })).toMatchObject({
    block: true,
    reason: expect.stringContaining("adapter-unavailable"),
  });
  f.publish("strict", false);
  expect(await f.evaluate("read", { path: join(f.home, "Documents/x") })).toBeUndefined();
  await expect(f.spawn("unrecognized-program")).resolves.toBeUndefined();
  f.publish("invalid-mode", false);
  expect(
    await f.evaluate("write", { path: join(f.workspace, "safe"), content: "safe" }),
  ).toMatchObject({ block: true });
});
it("shadow compares the new baseline, not legacy content false positives", async () => {
  const f = fixture();
  f.publish("shadow");
  expect(
    await f.evaluate("write", {
      path: join(f.workspace, "safe"),
      content: "/Users/other/Documents",
    }),
  ).toBeUndefined();
  expect(JSON.stringify(f.entries)).toContain("allow:permitted:structured-path");
  expect(await f.evaluate("read", { path: join(f.home, "Documents/x") })).toMatchObject({
    block: true,
  });
  expect(JSON.stringify(f.entries)).toContain("protected-location");
  f.publish("strict");
  expect(
    await f.evaluate("write", {
      path: join(f.workspace, "safe"),
      content: "/Users/other/Documents",
    }),
  ).toBeUndefined();
});
it("strict retains Pi lexical normalization and finite tool schemas", async () => {
  const f = fixture();
  f.publish("strict");
  expect(
    await f.evaluate("write", { path: join(f.workspace, "safe"), content: "$(not shell input)" }),
  ).toBeUndefined();
  expect(
    await f.evaluate("write", { path: "file:///outside/not-opened", content: "safe" }),
  ).toMatchObject({ block: true });
  const deeper = join(f.workspace, "deep/deeper");
  mkdirSync(deeper, { recursive: true });
  symlinkSync(deeper, join(f.workspace, "link"));
  expect(await f.evaluate("write", { path: "link/../../outside", content: "safe" })).toMatchObject({
    block: true,
  });
  expect(await f.evaluate("write", { path: "@a\u202fb", content: "safe" })).toBeUndefined();
  expect(await f.evaluate("custom-tool", { content: "unknown schema" })).toMatchObject({
    block: true,
  });
});
it("checks literal and Pi fallback spellings without rewriting write paths", async () => {
  const f = fixture();
  const privacy = join(f.home, "Documents");
  mkdirSync(privacy, { recursive: true });
  symlinkSync(privacy, join(f.workspace, "@private"));
  symlinkSync(privacy, join(f.workspace, "space\u202fPM.txt"));
  for (const mode of ["baseline", "shadow", "strict"]) {
    f.publish(mode);
    expect(await f.evaluate("write", { path: "@private/x", content: "x" })).toMatchObject({
      block: true,
    });
    expect(await f.evaluate("read", { path: "space PM.txt" })).toMatchObject({ block: true });
    expect(await f.evaluate("write", { path: "space PM.txt", content: "x" })).toBeUndefined();
  }
});
it("canonical symlink denial wins in all modes, including bundled paths", async () => {
  const f = fixture();
  const bundled = join(
    f.home,
    "Library/Application Support/com.pivan.app/harness-skills/g/.agents/skills",
  );
  mkdirSync(join(bundled, "task"), { recursive: true });
  const privacy = join(f.home, "Library/Messages");
  mkdirSync(privacy, { recursive: true });
  const helper = join(bundled, "task/task-state.md");
  symlinkSync(join(privacy, "owned-fixture.md"), helper);
  vi.stubEnv("PIVAN_BUILTIN_SKILLS_ROOT", bundled);
  writeFileSync(join(privacy, "owned-fixture.md"), "never opened by a tool");
  for (const mode of ["baseline", "shadow", "strict"]) {
    f.publish(mode);
    expect(await f.evaluate("bash", { command: `grep -n -- '^#' '${helper}'` })).toMatchObject({
      block: true,
    });
    await expect(f.spawn(`grep -n -- '^#' '${helper}'`)).rejects.toThrow("protected-location");
  }
});
it("caps only comparison; missing parser stops shadow but not baseline fallback enforcement", async () => {
  const f = fixture();
  f.publish("shadow");
  for (let i = 0; i < 505; i++)
    await f.evaluate("write", { path: join(f.workspace, "safe"), content: "safe" });
  expect(f.entries).toHaveLength(500);
  expect(f.entries[499]).toMatchObject({ sampleCount: 500 });
  await expect(f.spawn(`cat '${f.home}/Documents/x'`)).rejects.toThrow("protected-location");
  const other = fixture();
  other.publish("shadow");
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", join(other.root, "missing"));
  await expect(other.spawn("pwd")).resolves.toBeUndefined();
  await expect(other.spawn("pwd")).resolves.toBeUndefined();
  expect(other.entries).toHaveLength(1);
});
it("permits web search by name in every mode while strict still refuses unknown tools", async () => {
  const f = fixture();
  for (const mode of ["baseline", "shadow", "strict"]) {
    f.publish(mode);
    expect(await f.evaluate("web_search", { question: "what is new?" })).toBeUndefined();
  }
  expect(await f.evaluate("web_fetch", { url: "https://example.com" })).toMatchObject({
    block: true,
    reason: expect.stringContaining("tool-schema-unsupported"),
  });
});
