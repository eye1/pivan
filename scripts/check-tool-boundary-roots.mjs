#!/usr/bin/env node
// Inert registered strict regression: no Bash execution and no shadow comparison.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
assert(
  process.argv[2] && process.argv[3],
  "Usage: check-tool-boundary-roots.mjs <fresh-native-export> <new-evidence-report>",
);
const fixture = resolve(process.argv[2]);
const cwd = join(fixture, "workspace");
const home = join(fixture, "fake-home");
mkdirSync(join(home, ".pi/agent"), { recursive: true });
mkdirSync(join(fixture, "temporary"));
const config = join(fixture, "active.json");
copyFileSync(join(fixture, "mode-strict.json"), config);
for (const key of Object.keys(process.env)) if (key.startsWith("PIVAN_")) delete process.env[key];
Object.assign(process.env, {
  HOME: home,
  TMPDIR: join(fixture, "temporary"),
  PI_CODING_AGENT_DIR: join(home, ".pi/agent"),
  PIVAN_WORKSPACE_ROOT: cwd,
  PIVAN_TOOL_BOUNDARY_GUARD_CONFIG: config,
  PIVAN_REPOSITORIES_ROOT: join(fixture, "repos"),
  PIVAN_WORKTREE_ROOT: join(fixture, "trees"),
});
const sdkRoot = join(repo, "src-tauri/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent");
const sdk = await import(pathToFileURL(join(sdkRoot, "dist/index.js")));
const { ExtensionRunner } = await import(
  pathToFileURL(join(sdkRoot, "dist/core/extensions/runner.js"))
);
const loader = new sdk.DefaultResourceLoader({
  cwd,
  agentDir: process.env.PI_CODING_AGENT_DIR,
  noExtensions: true,
  noSkills: true,
  noPromptTemplates: true,
  noThemes: true,
  noContextFiles: true,
  additionalExtensionPaths: [join(fixture, "extensions/pivanBoundaryRuntime.mjs")],
});
await loader.reload();
const loaded = loader.getExtensions();
assert.deepEqual(loaded.errors, []);
const entries = [];
loaded.runtime.appendEntry = (type, data) => entries.push({ type, data });
const manager = sdk.SessionManager.inMemory(cwd);
const runner = new ExtensionRunner(loaded.extensions, loaded.runtime, cwd, manager, {});
const errors = [];
runner.onError((error) => errors.push(error));
const evaluate = (path, toolName = "read") =>
  runner.emitToolCall({
    type: "tool_call",
    toolName,
    toolCallId: "inert-root-regression",
    input: { path, content: "authored fixture" },
  });
const denied = async (path, toolName = "read") => {
  const result = await evaluate(path, toolName);
  assert.equal(result?.block, true);
  assert.match(result.reason, /structured-path.*forbidden/);
};
const started = performance.now();
assert.equal(await evaluate(join(cwd, "safe.txt")), undefined);
const safePathCheckMs = performance.now() - started;
const outside = join(fixture, "outside.txt");
writeFileSync(outside, "owned synthetic fixture; never read by a tool\n");
process.env.PIVAN_WORKSPACE_ROOT = "/";
await denied(outside);
process.env.PIVAN_WORKSPACE_ROOT = cwd;
process.env.PIVAN_REPOSITORIES_ROOT = "/";
await denied(outside);
process.env.PIVAN_REPOSITORIES_ROOT = join(fixture, "repos");
const alias = join(fixture, "root-alias");
symlinkSync(home, alias);
process.env.PIVAN_WORKSPACE_ROOT = alias;
await denied(join(alias, "unopened"), "write");
process.env.PIVAN_WORKSPACE_ROOT = cwd;
// Legacy function encoding is data only: the registered pre-exec hook must refuse it.
process.env.pwd = "() { printf synthetic; }";
const tool = loaded.extensions[0].tools.get("bash").definition;
await assert.rejects(
  tool.execute(
    "inert-inherited-function",
    { command: "pwd -P", timeout: 10 },
    new AbortController().signal,
    undefined,
    { cwd, isProjectTrusted: () => false, sessionManager: manager },
  ),
  /ambient-shell-effects/,
);
delete process.env.pwd;
assert.equal(entries.filter((entry) => entry.type === "pivan-boundary-shadow").length, 0);
assert.deepEqual(errors, []);
const hash = createHash("sha256");
for (const name of readdirSync(join(fixture, "extensions")).sort())
  hash.update(name).update(readFileSync(join(fixture, "extensions", name)));
const report = {
  schemaVersion: 1,
  timestamp: new Date().toISOString(),
  layer:
    "actual native-materialized extension, pinned SDK registered tool preflight; inert strict cases only",
  extensionAssetSha256: hash.digest("hex"),
  safePathCheckMs: Math.round(safePathCheckMs * 100) / 100,
  checks: [
    "known scoped path permitted",
    "broad launch root denied",
    "broad catalog root denied",
    "canonical home-root redirect denied",
    "legacy inherited function encoding refused before local execution",
  ],
  executedShellCalls: 0,
  bashCallsRefusedBeforeExec: 1,
  shadowComparisons: 0,
  screenshot: "not applicable — nonvisual inert registered guard regression",
};
writeFileSync(resolve(process.argv[3]), JSON.stringify(report, null, 2) + "\n", {
  flag: "wx",
  mode: 0o600,
});
console.log(JSON.stringify(report, null, 2));
