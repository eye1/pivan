#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
assert(
  process.argv[2] && process.argv[3],
  "Usage: smoke-tool-boundary.mjs <native-export-fixture> <new-evidence-report>",
);
const fixture = resolve(process.argv[2]);
const output = resolve(process.argv[3]);
const cwd = join(fixture, "workspace");
const modules = join(repo, "src-tauri/bundled-pi-cli/node_modules");
const sdkRoot = join(modules, "@earendil-works/pi-coding-agent");
assert.equal(JSON.parse(readFileSync(join(sdkRoot, "package.json"))).version, "1.10.0");
assert(existsSync(join(fixture, "extensions/pivanBoundaryRuntime.mjs")));
assert(
  !existsSync(join(fixture, "extensions/node_modules")),
  "No sibling source-tree/global dependency fallback",
);
for (const name of Object.keys(process.env))
  if (
    /^(?:PIVAN_|GIT_|BASH_FUNC_|LD_|DYLD_)/.test(name) ||
    ["BASH_ENV", "SHELLOPTS", "BASHOPTS", "ENV", "CDPATH"].includes(name)
  )
    delete process.env[name];
const home = join(fixture, "home");
const agentDir = join(home, ".pi/agent");
const temporary = join(fixture, "temporary");
mkdirSync(agentDir, { recursive: true });
mkdirSync(temporary);
const manifestPath = join(fixture, "context.boundary-context.json");
const manifest = JSON.parse(readFileSync(manifestPath));
const config = join(fixture, "active-guard.json");
Object.assign(process.env, {
  HOME: home,
  PI_CODING_AGENT_DIR: agentDir,
  PI_OFFLINE: "1",
  PI_SKIP_VERSION_CHECK: "1",
  TMPDIR: temporary,
  PATH: `${manifest.pythonBin}:/usr/bin:/bin:/usr/local/bin`,
  BASH_ENV: join(fixture, "context.sh"),
  PIVAN_WORKSPACE_ROOT: cwd,
  PIVAN_REPOSITORIES_ROOT: join(fixture, "repos"),
  PIVAN_WORKTREE_ROOT: join(fixture, "trees"),
  PIVAN_TOOL_BOUNDARY_GUARD_CONFIG: config,
  PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT: manifestPath,
  PIVAN_TOOL_BOUNDARY_PARSER_ROOT: modules,
});
const publish = (mode) => copyFileSync(join(fixture, `mode-${mode}.json`), config);
publish("baseline");
const sdk = await import(pathToFileURL(join(sdkRoot, "dist/index.js")));
const { ExtensionRunner } = await import(
  pathToFileURL(join(sdkRoot, "dist/core/extensions/runner.js"))
);
const loader = new sdk.DefaultResourceLoader({
  cwd,
  agentDir,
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
assert.equal(loaded.extensions.length, 1);
const extension = loaded.extensions[0];
const tool = extension.tools.get("bash").definition;
const entries = [];
loaded.runtime.appendEntry = (type, data) => entries.push({ type, data });
const manager = sdk.SessionManager.inMemory(cwd);
const runner = new ExtensionRunner(loaded.extensions, loaded.runtime, cwd, manager, {});
const errors = [];
runner.onError((error) => errors.push(error));
const ctx = { cwd, isProjectTrusted: () => false, sessionManager: manager };
for (const handler of extension.handlers.get("session_start") || [])
  await handler({ type: "session_start", reason: "startup" }, ctx);
let calls = 0;
async function run(command) {
  const id = `authored-smoke-${++calls}`;
  const blocked = await runner.emitToolCall({
    type: "tool_call",
    toolName: "bash",
    toolCallId: id,
    input: { command },
  });
  if (blocked?.block) throw new Error(blocked.reason);
  return tool.execute(id, { command, timeout: 10 }, new AbortController().signal, undefined, ctx);
}
const text = (result) =>
  result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
assert.equal(text(await run("printf '%d' 3")), "3", "Baseline retains the existing executor");
assert.equal(text(await run("cat safe.txt")).trim(), "native fixture");
const primary = join(fixture, "repos", "primary fixture");
mkdirSync(primary, { recursive: true });
const fixtureGit = (...args) =>
  execFileSync("/usr/bin/git", ["-C", primary, ...args], {
    env: { HOME: home, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" },
    encoding: "utf8",
  }).trim();
fixtureGit("init", "-qb", "main");
writeFileSync(join(primary, "readme.txt"), "shared primary fixture\n");
fixtureGit("add", "--", "readme.txt");
fixtureGit(
  "-c",
  "user.name=Fixture",
  "-c",
  "user.email=fixture@example.invalid",
  "commit",
  "-qm",
  "Initial",
);
fixtureGit("update-ref", "refs/remotes/origin/main", "HEAD");
const primaryGit = `git -C '${primary.replaceAll("'", "'\\''")}'`;
await assert.rejects(run(`${primaryGit} checkout origin/main`), /primary-checkout-move/);
assert.equal(fixtureGit("symbolic-ref", "HEAD"), "refs/heads/main");
assert.equal(
  text(await run(`${primaryGit} show origin/main:readme.txt`)).trim(),
  "shared primary fixture",
);
const protectedScenarios = [
  "cat ~/Documents/never-opened",
  "find / -name never-opened",
  "echo $(cat ~/Library/Mail/never-opened)",
  "bash -c 'cat ~/Documents/never-opened'",
  "python3 -c 'open(\"~/Documents/never-opened\")'",
];
for (const command of protectedScenarios)
  await assert.rejects(run(command), /protected-location|broad-scan/);
const inertAllowed = [
  "git diff HEAD~1",
  "awk '$2 ~ /re/' safe.txt",
  "pivan-harness trace append trace.md --bullet '~/Documents ~11 MB'",
];
for (const command of inertAllowed)
  assert.equal(
    await runner.emitToolCall({
      type: "tool_call",
      toolName: "bash",
      toolCallId: `inert-${++calls}`,
      input: { command },
    }),
    undefined,
  );
publish("shadow");
const workload = [
  "pwd -P",
  "printf '%s' fixture",
  "/usr/bin/head -n 1 safe.txt",
  "/bin/ls -d .",
  "printf '%d' 3",
  "printf '%s' \"$PIVAN_SOURCE_WORKTREE\"",
];
for (const command of workload) {
  const result = await run(command);
  assert(!result.isError);
  if (command.includes("SOURCE_WORKTREE"))
    assert(
      text(result).endsWith("/source-worktree"),
      "Late native source exports remain effective",
    );
}
const shadow = entries.filter((entry) => entry.type === "pivan-boundary-shadow");
assert.equal(shadow.length, workload.length);
assert(shadow.at(-1).data.counts["allow:permitted:supported"] >= 4);
assert(shadow.at(-1).data.counts["allow:unknown:printf-format"] >= 1);
assert(shadow.at(-1).data.counts["allow:unknown:literal-binding-unresolved"] >= 1);
const reviewedShadow = {
  calls: shadow.length,
  aggregate: shadow.at(-1).data,
  comparisonElapsedMs: shadow.map((entry) => entry.data.elapsedMs),
  maximumComparisonMs: Math.max(...shadow.map((entry) => entry.data.elapsedMs)),
  disposition:
    "Four static supported calls permitted; unsupported format and unbound late alias remained advisory unknown; all six retained baseline execution.",
};
writeFileSync(`${output}.shadow.json`, JSON.stringify(reviewedShadow, null, 2) + "\n", {
  flag: "wx",
  mode: 0o600,
});
publish("strict");
for (const command of protectedScenarios)
  await assert.rejects(run(command), /protected-location|broad-scan/);
assert.equal(text(await run("printf '%s' strict-supported")), "strict-supported");
assert.equal(text(await run("/usr/bin/head -n 1 safe.txt")).trim(), "native fixture");
await assert.rejects(run("printf '%d' 3"), /printf-format/);
await assert.rejects(run("printf '%s' \"$PIVAN_SOURCE_WORKTREE\""), /literal-binding-unresolved/);
await assert.rejects(run("printf fixture > never-created"), /syntax-unsupported/);
assert(!existsSync(join(cwd, "never-created")));
writeFileSync(join(fixture, "outside.txt"), "owned synthetic outside-root fixture\n");
await assert.rejects(run("/usr/bin/head ../outside.txt"), /path-outside-scope/);
await assert.rejects(run("'unterminated"), /parse-error/);
const savedParser = process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT;
process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT = join(fixture, "missing-parser");
await assert.rejects(run("pwd -P"), /parser-unavailable/);
process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT = savedParser;
const startup = readFileSync(process.env.BASH_ENV);
writeFileSync(process.env.BASH_ENV, Buffer.concat([startup, Buffer.from("\n# changed\n")]));
await assert.rejects(run("pwd -P"), /startup-changed/);
writeFileSync(process.env.BASH_ENV, startup);
writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ shellCommandPrefix: "cd ." }));
await assert.rejects(run("pwd -P"), /shell-prefix/);
writeFileSync(join(agentDir, "settings.json"), "{}");
writeFileSync(config, "{");
await assert.rejects(run("pwd -P"), /config-unavailable/);
publish("off");
assert.equal(
  await runner.emitToolCall({
    type: "tool_call",
    toolName: "read",
    toolCallId: "off-inert",
    input: { path: "/Users" },
  }),
  undefined,
);
assert.equal(
  await runner.emitCacheWarmingDecision({
    type: "cache_warming_decision",
    action: "warm",
    warmCost: 1,
    missCost: 2,
    continuationProbability: 1,
  }),
  "stop",
);
publish("baseline");
assert.equal(
  text(await run("printf '%d' 3")),
  "3",
  "Rollback is an explicit native config choice, not error fallback",
);
assert.deepEqual(errors, []);
const digest = createHash("sha256");
for (const name of readdirSync(join(fixture, "extensions")).sort())
  digest.update(name).update(readFileSync(join(fixture, "extensions", name)));
const report = {
  schemaVersion: 1,
  timestamp: new Date().toISOString(),
  layer:
    "actual Rust-materialized extension/startup/mode snapshots loaded in the pinned SDK; registered tool hooks plus actual benign local shell execution; no provider or GUI/operator-app action",
  extensionAssetSha256: digest.digest("hex"),
  nativeStartupSha256: manifest.startupSha256,
  packageVersion: "1.10.0",
  parser: "web-tree-sitter 0.27.3 / tree-sitter-bash 0.25.1",
  shadow: reviewedShadow,
  authoredToolCalls: calls,
  liveSdkSessions: 1,
  strict:
    "supported execution passed; unknown/forbidden/parse/dependency/startup/prefix/config cases denied before local exec; no automatic mode downgrade",
  baseline:
    "benign real Bash and structural data allowed; five protected/broad scenarios denied at registered hooks before execution in baseline and strict",
  primaryCheckout:
    "Baseline SDK hook refused checkout of origin/main in a real disposable primary; HEAD remained attached to main and a real git show read the same ref.",
  controls:
    "native off preserved; warming stayed independently stopped; explicit baseline rollback preserved prior executor",
  screenshot: "not applicable — nonvisual classification/replay/runtime behavior",
  limits:
    "No OS sandbox, installed adoption, GUI presentation or universal utility/config/context coverage claimed. Canonicalization/manifest checks remain check-time facts with races.",
};
writeFileSync(output, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
