#!/usr/bin/env node
// Inert registered boundary regression: no Bash execution and no shadow comparison.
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
const modules = join(repo, "src-tauri/bundled-pi-cli/node_modules");
const sdkRoot = join(modules, "@earendil-works/pi-coding-agent");
assert.equal(JSON.parse(readFileSync(join(sdkRoot, "package.json"))).version, "1.5.2");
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

// T0214: exercise both repaired preflight families over native-produced bytes.
// These calls only emit admission events. Unknown strict commands below are
// deliberately refused by the actual delegate before any local shell can run.
const manifestPath = join(fixture, "context.boundary-context.json");
const manifest = JSON.parse(readFileSync(manifestPath));
const bundled = join(
  home,
  "Library/Application Support/com.pivan.app/harness-skills/generation/.agents/skills",
);
mkdirSync(join(bundled, "rh-task"), { recursive: true });
const helper = join(bundled, "rh-task/task-state.md");
writeFileSync(helper, "## Owned synthetic guidance\n");
Object.assign(process.env, {
  BASH_ENV: join(fixture, "context.sh"),
  PATH: `${manifest.pythonBin}:/usr/bin:/bin`,
  PIVAN_BUILTIN_SKILLS_ROOT: bundled,
  PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT: manifestPath,
  PIVAN_TOOL_BOUNDARY_PARSER_ROOT: modules,
});
const trace =
  'pivan-harness trace append "${PIVAN_TASK_PATH}/trace.md" --note "Timing ~0.25s" --bullet "Capture took ~100ms."';
const batch = `node '${join(cwd, "capture.mjs")}' > '${join(cwd, "capture.json")}'\n${trace}`;
const read = `rg -n -- '^## ' '${helper}'`;
// T0219: sanitized inert literal stdin body; never executed.
const stdinTrace =
  "pivan-harness trace append \"${PIVAN_TASK_PATH}/trace.md\" --stdin <<'TRACE_BODY'\n- Reviewed inputs (~247 MB); literal data.\nTRACE_BODY";
const stdinBatch = `${stdinTrace}\ncd '${cwd}' && true > '${join(cwd, "out.log")}' 2>&1; printf 'exit=%s\\n' "$?"`;
const evaluateBash = (command) =>
  runner.emitToolCall({
    type: "tool_call",
    toolName: "bash",
    toolCallId: "inert-T0214",
    input: { command },
  });
copyFileSync(join(fixture, "mode-baseline.json"), config);
for (const command of [
  trace,
  batch,
  stdinTrace,
  stdinBatch,
  read,
  read.replace("rg -n", "grep -n"),
])
  assert.equal(await evaluateBash(command), undefined);
for (const command of [
  `${batch}; ls /Users`,
  `${read}; ls /`,
  `${read}; rm '${helper}'`,
  `${read} > '${helper}'`,
  read.replace("rg -n", "rg --follow -n"),
  read.replace(helper, `${bundled}/../other.md`),
  `${trace} --bullet '~100ms/child'`,
  `${stdinBatch}\nls /Users`,
  `ls /Users\n${stdinTrace}`,
  stdinTrace.replace("<<'TRACE_BODY'", "<<TRACE_BODY"),
  stdinTrace.replace("--stdin", "--stdin > /Users/trace.out"),
])
  assert.equal((await evaluateBash(command))?.block, true);
// Missing native proof must not be replaced by a matching ambient spelling.
process.env.PIVAN_TASK_PATH = manifest.literals.PIVAN_TASK_PATH;
delete process.env.PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT;
assert.equal((await evaluateBash(trace))?.block, true);
assert.equal((await evaluateBash(stdinTrace))?.block, true);
process.env.PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT = manifestPath;
delete process.env.PIVAN_TASK_PATH;
copyFileSync(join(fixture, "mode-strict.json"), config);
assert.equal(await evaluateBash(trace), undefined);
await assert.rejects(
  tool.execute(
    "inert-T0214-strict",
    { command: trace, timeout: 10 },
    new AbortController().signal,
    undefined,
    { cwd, isProjectTrusted: () => false, sessionManager: manager },
  ),
  /Pivan strict tool boundary: command-unsupported \(unknown\)/,
);
// Legacy admission of the stdin trace is not strict authorization.
assert.equal(await evaluateBash(stdinTrace), undefined);
await assert.rejects(
  tool.execute(
    "inert-T0219-strict",
    { command: stdinTrace, timeout: 10 },
    new AbortController().signal,
    undefined,
    { cwd, isProjectTrusted: () => false, sessionManager: manager },
  ),
  /Pivan strict tool boundary: /,
);
assert.equal(entries.filter((entry) => entry.type === "pivan-boundary-shadow").length, 0);
assert.deepEqual(errors, []);
const hash = createHash("sha256");
for (const name of readdirSync(join(fixture, "extensions")).sort())
  hash.update(name).update(readFileSync(join(fixture, "extensions", name)));
const report = {
  schemaVersion: 1,
  timestamp: new Date().toISOString(),
  layer:
    "actual native-materialized extension, pinned SDK registered preflight and strict pre-exec refusals; inert cases only",
  extensionAssetSha256: hash.digest("hex"),
  safePathCheckMs: Math.round(safePathCheckMs * 100) / 100,
  checks: [
    "known scoped path permitted",
    "broad launch root denied",
    "broad catalog root denied",
    "canonical home-root redirect denied",
    "legacy inherited function encoding refused before local execution",
    "native-bound trace note/bullet durations and combined batch admitted at preflight",
    "exact advertised rg/grep helper lookup admitted at preflight",
    "adjacent broad operands, bundled mutation/traversal/follow/redirect and duration path suffix denied",
    "ambient task variable without native proof denied",
    "strict unknown trace command still refused before local execution",
    "T0219 native-bound literal trace stdin body and adjacent batch admitted at preflight",
    "T0219 adjacent /Users operations before/after, unquoted delimiter, redirected header and ambient-only task variable denied",
    "T0219 strict stdin trace still refused before local execution",
  ],
  executedShellCalls: 0,
  bashCallsRefusedBeforeExec: 3,
  shadowComparisons: 0,
  screenshot: "not applicable — nonvisual inert registered guard regression",
};
writeFileSync(resolve(process.argv[3]), JSON.stringify(report, null, 2) + "\n", {
  flag: "wx",
  mode: 0o600,
});
console.log(JSON.stringify(report, null, 2));
