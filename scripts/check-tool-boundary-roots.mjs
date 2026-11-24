#!/usr/bin/env node
// Native-materialized, inert hook regression. No protected tool or shell executes.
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
  "Usage: check-tool-boundary-roots.mjs <fresh-native-export> <new-report>",
);
const fixture = resolve(process.argv[2]),
  output = resolve(process.argv[3]);
const cwd = join(fixture, "workspace"),
  home = join(fixture, "fake-home"),
  config = join(fixture, "active.json");
mkdirSync(join(home, ".pi/agent"), { recursive: true });
for (const key of Object.keys(process.env)) if (key.startsWith("PIVAN_")) delete process.env[key];
const modules = join(repo, "src-tauri/bundled-pi-cli/node_modules"),
  sdkRoot = join(modules, "@earendil-works/pi-coding-agent");
Object.assign(process.env, {
  HOME: home,
  PI_CODING_AGENT_DIR: join(home, ".pi/agent"),
  PIVAN_WORKSPACE_ROOT: cwd,
  PIVAN_TOOL_BOUNDARY_GUARD_CONFIG: config,
  PIVAN_TOOL_BOUNDARY_PARSER_ROOT: modules,
});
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
const manager = sdk.SessionManager.inMemory(cwd),
  runner = new ExtensionRunner(loaded.extensions, loaded.runtime, cwd, manager, {});
const errors = [];
runner.onError((error) => errors.push(error));
let calls = 0;
const evaluate = (toolName, input) =>
  runner.emitToolCall({ type: "tool_call", toolName, toolCallId: `inert-${++calls}`, input });
const publish = (mode) => copyFileSync(join(fixture, `mode-${mode}.json`), config);
const denied = async (tool, input, reason) => {
  const result = await evaluate(tool, input);
  assert.equal(result?.block, true);
  assert.match(result.reason, reason);
};
const bundled = join(
  home,
  "Library/Application Support/com.pivan.app/harness-skills/g/.agents/skills",
);
mkdirSync(join(bundled, "task"), { recursive: true });
const helper = join(bundled, "task/SKILL.md");
writeFileSync(helper, "# fixture\n");
process.env.PIVAN_BUILTIN_SKILLS_ROOT = bundled;
const protectedTarget = join(home, "Documents/never-opened");
symlinkSync(protectedTarget, join(cwd, "broken-protected-link"));
publish("baseline");
for (const command of [
  `rg -n '^#' '${helper}'`,
  `sed -n '1,10p' '${helper}'`,
  `awk '/^#/' '${helper}'`,
  "git diff HEAD~1",
  "pivan-harness trace append trace.md --bullet '~/Documents ~11 MB'",
  "cat <<'BODY'\n~/Documents ~11 MB\nBODY",
])
  assert.equal(await evaluate("bash", { command }), undefined);
assert.equal(
  await evaluate("write", { path: join(cwd, "safe"), content: protectedTarget }),
  undefined,
);
assert.equal(await evaluate("read", { path: join(home, "Library/Logs/log") }), undefined);
for (const tool of ["read", "write", "edit", "ls", "grep", "find"])
  await denied(tool, { path: protectedTarget }, /protected-location/);
for (const command of [
  "find / -name x",
  "rg x ~",
  "grep -r x ~/Library",
  "du -sh ~/Library/*",
  "ls -R ~",
])
  await denied("bash", { command }, /broad-scan/);
await denied("read", { path: join(cwd, "broken-protected-link") }, /protected-location/);
await denied(
  "bash",
  { command: "printf fixture | python3 <<'PY'\nPath.home() / 'Library' / 'Messages'\nPY" },
  /protected-location/,
);
// Strict's separate root allow-list remains closed even for otherwise benign targets.
publish("strict");
const outside = join(fixture, "outside.txt");
writeFileSync(outside, "owned fixture\n");
for (const root of ["/", home]) {
  process.env.PIVAN_WORKSPACE_ROOT = root;
  await denied("read", { path: outside }, /structured-path.*forbidden/);
}
process.env.PIVAN_WORKSPACE_ROOT = cwd;
for (const tool of ["read", "write"])
  await denied(tool, { path: protectedTarget }, /protected-location/);
process.env.pwd = "() { printf synthetic; }";
await assert.rejects(
  loaded.extensions[0].tools
    .get("bash")
    .definition.execute(
      "inert-function",
      { command: "pwd -P", timeout: 10 },
      new AbortController().signal,
      undefined,
      { cwd, isProjectTrusted: () => false, sessionManager: manager },
    ),
  /ambient-shell-effects/,
);
delete process.env.pwd;
assert.deepEqual(errors, []);
const digest = createHash("sha256");
for (const name of readdirSync(join(fixture, "extensions")).sort())
  digest.update(name).update(readFileSync(join(fixture, "extensions", name)));
const report = {
  schemaVersion: 1,
  layer: "native-materialized real SDK registered hooks; inert calls only",
  extensionAssetSha256: digest.digest("hex"),
  calls,
  result:
    "structural data and targeted app paths allowed; protected/broad paths and symlinks blocked; independent strict roots/ambient-shell checks retained",
  screenshot: "not applicable — nonvisual tool admission",
  limits: "No protected access, provider, installed-app or OS isolation claim",
};
writeFileSync(output, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
