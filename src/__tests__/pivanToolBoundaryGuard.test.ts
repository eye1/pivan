// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import guard from "../piExtensions/pivanToolBoundaryGuard";
import { pinShellParserClock } from "./factories/shellParserClock";

beforeEach(pinShellParserClock);

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "pivan-baseline-hook-"));
  dirs.push(dir);
  const config = join(dir, "guard.json");
  writeFileSync(config, JSON.stringify({ schemaVersion: 1, enabled: true, mode: "baseline" }));
  vi.stubEnv("HOME", "/Users/synthetic");
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", config);
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", resolve("node_modules"));
  let hook!: Parameters<Parameters<typeof guard>[0]["on"]>[1];
  const delegate = guard(
    {
      on: (event, handler) => {
        if (event === "tool_call") hook = handler;
      },
    },
    true,
  );
  const notify = vi.fn();
  const evaluate = (toolName: string, input: unknown, cwd = "/work") =>
    hook({ toolName, input }, { cwd, ui: { notify } });
  return { evaluate, delegate, notify };
}
it("awaits baseline parsing and distinguishes data roles at the registered hook", async () => {
  const f = fixture();
  for (const command of [
    "git diff HEAD~1",
    "awk '$2 ~ /re/' file",
    "echo '~/Documents'",
    "pivan-harness trace append trace.md --bullet '~/Documents'",
    "cat <<'BODY'\n~/Documents\nBODY",
    "cat '/Users/synthetic/Library/Application Support/com.pivan.app/workspace.json'",
  ])
    expect(await f.evaluate("bash", { command })).toBeUndefined();
  for (const command of [
    "cat ~/Documents/x",
    "echo $(cat ~/Library/Mail/x)",
    "bash -c 'cat ~/Documents/x'",
    "find / -name x",
    "rg x ~",
  ])
    expect(await f.evaluate("bash", { command })).toMatchObject({
      block: true,
      reason: expect.stringContaining("Blocked by Pivan tool boundary:"),
    });
});
it("structured contents are never reinterpreted; only selected path fields are checked", async () => {
  const f = fixture();
  expect(
    await f.evaluate("write", { path: "safe", content: "/Users/other/Documents" }),
  ).toBeUndefined();
  expect(await f.evaluate("grep", { path: "~", pattern: "safe" })).toMatchObject({
    block: true,
    reason: expect.stringContaining("broad-scan"),
  });
  expect(await f.evaluate("read", { path: "~/Library/Logs/log" })).toBeUndefined();
  expect(await f.evaluate("read", { path: "~/Documents/x" })).toMatchObject({ block: true });
});
it("notifies on parser fallback, including allowed fallbacks", async () => {
  const f = fixture();
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", "/missing/parser");
  expect(await f.evaluate("bash", { command: "git diff HEAD~1" })).toBeUndefined();
  expect(f.notify).toHaveBeenCalledWith(expect.stringContaining("literal fallback"), "warning");
  expect(await f.evaluate("bash", { command: "cat ~/Documents/x" })).toMatchObject({
    block: true,
    reason: expect.stringContaining("fallback-protected-literal"),
  });
});
it("rechecks the actual post-hook cwd even in baseline and after shadow caps", async () => {
  const f = fixture();
  expect(await f.evaluate("bash", { command: "cat Messages/x" })).toBeUndefined();
  await expect(
    f.delegate(
      { command: "cat Messages/x", cwd: "/Users/synthetic/Library", env: {} },
      { userCommand: "cat Messages/x", shellPath: "/bin/bash" },
    ),
  ).rejects.toThrow("protected-location");
});
