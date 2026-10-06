#!/usr/bin/env node
// Offline production-extension compatibility test. No provider/session/settings mutation.
import assert from "node:assert/strict";
import {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.argv[2])
  throw new Error(
    "Usage: node scripts/test-tool-log-origin.mjs <fresh-scratch-fixture> [pi-sdk-root]",
  );
const fixture = resolve(process.argv[2]);
if (existsSync(fixture)) throw new Error("Fixture already exists; choose a fresh scratch child");
mkdirSync(fixture, { recursive: true });
const cwd = join(fixture, "workspace with spaces");
const agentDir = join(fixture, "home/.pi/agent");
const temporary = join(fixture, "temporary");
for (const directory of [cwd, join(cwd, ".git"), agentDir, temporary])
  mkdirSync(directory, { recursive: true });
process.env.HOME = join(fixture, "home");
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_OFFLINE = "1";
process.env.TMPDIR = temporary;
process.env.PIVAN_WORKSPACE_ROOT = cwd;
const sdkRoot = process.argv[3]
  ? resolve(process.argv[3])
  : join(repo, "src-tauri/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent");
const sdk = await import(pathToFileURL(join(sdkRoot, "dist/index.js")));
const prefix = "export PIVAN_ORIGIN_COMPAT_PROBE=effective-prefix; cd .; false";
writeFileSync(
  join(agentDir, "settings.json"),
  JSON.stringify({ shellCommandPrefix: prefix, shellPath: "/bin/bash" }),
);
mkdirSync(join(cwd, ".pi"), { recursive: true });
writeFileSync(
  join(cwd, ".pi/settings.json"),
  JSON.stringify({ shellCommandPrefix: "export PIVAN_ORIGIN_COMPAT_PROBE=project-prefix" }),
);
const capture = readFileSync(join(repo, "src-tauri/src/pi_rpc_ops.rs"), "utf8").match(
  /const LOG_ORIGIN_CAPTURE: &str = r#"([\s\S]*?)"#;/,
)?.[1];
assert.ok(capture, "Capture the exact native materialized function, not a replacement fixture");
const source = join(fixture, "source-facts.sh");
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
writeFileSync(source, `export PIVAN_SOURCE_WORKTREE=${quote(cwd)}\n`);
const bashEnv = join(fixture, "context.sh");
writeFileSync(
  bashEnv,
  `export PIVAN_WORKSPACE_ROOT=${quote(cwd)}\nexport PIVAN_HARNESS_PYTHON=${quote(process.env.PIVAN_HARNESS_PYTHON || "/Library/Pivan/python/bin/python3")}\nexport PI_SESSION_ID=external-rpc-not-pi-session\n. ${quote(source)}\n${capture}\n`,
);
process.env.BASH_ENV = bashEnv;
const loader = new sdk.DefaultResourceLoader({
  cwd,
  agentDir,
  noExtensions: true,
  noSkills: true,
  noPromptTemplates: true,
  noThemes: true,
  noContextFiles: true,
  additionalExtensionPaths: [join(repo, "src/piExtensions/pivanLogOrigin.mjs")],
});
await loader.reload();
const loaded = loader.getExtensions();
assert.deepEqual(loaded.errors, []);
assert.equal(loaded.extensions.length, 1);
const extension = loaded.extensions[0];
const tool = extension.tools.get("bash").definition;
const entries = [];
loaded.runtime.appendEntry = (type, data) => entries.push({ type, data });
const ctx = {
  cwd,
  isProjectTrusted: () => false,
  sessionManager: { getSessionId: () => "actual-pi-session", getSessionFile: () => undefined },
};
for (const handler of extension.handlers.get("session_start"))
  await handler({ type: "session_start" }, ctx);
const command = 'printf "<%s>:status=%s" "$PIVAN_ORIGIN_COMPAT_PROBE" "$?"';
const baseline = sdk.createBashToolDefinition(cwd, {
  commandPrefix: prefix,
  shellPath: "/bin/bash",
});
const expected = await baseline.execute(
  "baseline",
  { command },
  new AbortController().signal,
  undefined,
  ctx,
);
const updates = [];
const result = await tool.execute(
  "call-1",
  { command },
  new AbortController().signal,
  (update) => updates.push(update),
  ctx,
);
assert.deepEqual(
  result.content,
  expected.content,
  "Configured prefix, shell and incoming status are unchanged",
);
assert.equal(result.details.pivanOrigin.toolCallId, "call-1");
assert.equal(
  result.details.pivanOrigin.sessionId,
  "actual-pi-session",
  "Not the externally assigned RPC session ID",
);
assert.equal(result.details.pivanOrigin.cwd, realpathSync(cwd));
assert.equal(result.details.pivanOrigin.values.PIVAN_SOURCE_WORKTREE, realpathSync(cwd));
assert.equal(entries.length, 1);
assert.equal(entries[0].type, "pivan-tool-origin");
assert.ok(updates.some((update) => update.details?.pivanOrigin?.toolCallId === "call-1"));
const privateCheck = await tool.execute(
  "private-env",
  { command: 'printf "<%s>" "${PIVAN_LOG_ORIGIN_RECEIPT-unset}"' },
  new AbortController().signal,
  undefined,
  ctx,
);
assert.equal(
  privateCheck.content[0].text,
  "<unset>",
  "Private correlation is removed before the user command",
);
const next = join(fixture, "second-worktree");
mkdirSync(next);
writeFileSync(
  source,
  `export PIVAN_SOURCE_WORKTREE=${quote(next)}\nexport PIVAN_SOURCE_REPO_2_WORKTREE=${quote(cwd)}\nexport SYNTHETIC_SECRET=do-not-capture\n`,
);
const changed = await tool.execute(
  "call-2",
  { command: "printf late-source" },
  new AbortController().signal,
  undefined,
  ctx,
);
assert.equal(changed.details.pivanOrigin.values.PIVAN_SOURCE_WORKTREE, realpathSync(next));
assert.equal(changed.details.pivanOrigin.values.PIVAN_SOURCE_REPO_2_WORKTREE, realpathSync(cwd));
assert.equal(JSON.stringify(entries).includes("do-not-capture"), false);
assert.equal(entries[0].data.values.PIVAN_SOURCE_WORKTREE, realpathSync(cwd));
// A running tool publishes invocation facts before completion, not only in its result.
let runningOrigin;
const running = tool.execute(
  "running",
  { command: "sleep 0.2; printf done" },
  new AbortController().signal,
  (update) => {
    runningOrigin = update.details?.pivanOrigin ?? runningOrigin;
  },
  ctx,
);
await new Promise((done) => setTimeout(done, 120));
assert.equal(runningOrigin?.toolCallId, "running");
await running;
const parallel = await Promise.all(
  ["parallel-a", "parallel-b"].map((id) =>
    tool.execute(
      id,
      { command: "sleep 0.1; printf parallel" },
      new AbortController().signal,
      undefined,
      ctx,
    ),
  ),
);
assert.deepEqual(
  parallel.map((v) => v.details.pivanOrigin.toolCallId),
  ["parallel-a", "parallel-b"],
);
const tracedPrefix = "export PIVAN_ORIGIN_COMPAT_PROBE=trusted-project; set -x; false";
writeFileSync(
  join(cwd, ".pi/settings.json"),
  JSON.stringify({ shellCommandPrefix: tracedPrefix, shellPath: "/bin/bash" }),
);
ctx.isProjectTrusted = () => true;
for (const handler of extension.handlers.get("session_switch"))
  await handler({ type: "session_switch" }, ctx);
const tracedExpected = await sdk
  .createBashToolDefinition(cwd, { commandPrefix: tracedPrefix, shellPath: "/bin/bash" })
  .execute("traced-baseline", { command }, new AbortController().signal, undefined, ctx);
const traced = await tool.execute(
  "traced",
  { command },
  new AbortController().signal,
  undefined,
  ctx,
);
assert.deepEqual(
  traced.content,
  tracedExpected.content,
  "Trusted project prefix, xtrace stderr and status remain unchanged",
);
for (const unsafePrefix of ["set -e; ! true", "cd() { :; }; false"]) {
  writeFileSync(
    join(cwd, ".pi/settings.json"),
    JSON.stringify({ shellCommandPrefix: unsafePrefix, shellPath: "/bin/bash" }),
  );
  for (const handler of extension.handlers.get("session_switch"))
    await handler({ type: "session_switch" }, ctx);
  const expectedUnsafe = await sdk
    .createBashToolDefinition(cwd, { commandPrefix: unsafePrefix, shellPath: "/bin/bash" })
    .execute("unsafe-baseline", { command }, new AbortController().signal, undefined, ctx);
  const actualUnsafe = await tool.execute(
    "unsafe-prefix",
    { command },
    new AbortController().signal,
    undefined,
    ctx,
  );
  assert.deepEqual(
    actualUnsafe.content,
    expectedUnsafe.content,
    "Unsupported errexit/function settings delegate exactly unchanged",
  );
  assert.equal(
    actualUnsafe.details?.pivanOrigin,
    undefined,
    "Unsupported settings must not fabricate origin proof",
  );
}
writeFileSync(
  join(cwd, ".pi/settings.json"),
  JSON.stringify({ shellCommandPrefix: tracedPrefix, shellPath: "/bin/bash" }),
);
for (const handler of extension.handlers.get("session_switch"))
  await handler({ type: "session_switch" }, ctx);
const controller = new AbortController();
const aborted = tool.execute("aborted", { command: "sleep 5" }, controller.signal, undefined, ctx);
setTimeout(() => controller.abort(), 40);
await assert.rejects(aborted, /abort/i);
await assert.rejects(
  tool.execute(
    "timeout",
    { command: "sleep 5", timeout: 0.05 },
    new AbortController().signal,
    undefined,
    ctx,
  ),
  /timed out|timeout/i,
);
assert.equal(
  readdirSync(temporary).filter((name) => name.startsWith("pivan-tool-origin-")).length,
  0,
  "Every receipt directory is disposed",
);
console.log(
  "PASS: production extension/config/status, live exact-call origin, late source changes, indexed facts, non-secret retention, abort/timeout, cleanup",
);
