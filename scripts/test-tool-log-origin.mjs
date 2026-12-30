#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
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
const python = process.env.PIVAN_HARNESS_PYTHON || "/Library/Pivan/python/bin/python3";
for (const key of Object.keys(process.env))
  if (key.startsWith("PIVAN_") || key.startsWith("GIT_")) delete process.env[key];
process.env.PIVAN_HARNESS_PYTHON = python;
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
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
const capture = readFileSync(join(repo, "src-tauri/src/pi_rpc_ops/shell_context.rs"), "utf8").match(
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
process.env.PIVAN_LOADED_SHELL_CONTEXT = bashEnv;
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
assert.equal(result.details.pivanInferredReads, undefined, "printf reads no file");
process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT = join(repo, "node_modules");
const readDir = join(cwd, "read dir");
mkdirSync(join(readDir, ".agents/skills/demo"), { recursive: true });
writeFileSync(join(readDir, ".agents/skills/demo/SKILL.md"), "# Demo\nline 2\n");
writeFileSync(join(readDir, "a.ts"), "one\ntwo\nthree\nfour\n");
writeFileSync(join(readDir, "b.ts"), "bee\n");
const readCommand =
  "D='read dir'; cd \"$D\"; cat .agents/skills/demo/SKILL.md; sed -n 2,3p a.ts && cat b.ts missing.ts";
const readExpected = await baseline.execute(
  "read-baseline",
  { command: readCommand },
  new AbortController().signal,
  undefined,
  ctx,
);
const readResult = await tool.execute(
  "read-call",
  { command: readCommand },
  new AbortController().signal,
  undefined,
  ctx,
);
assert.deepEqual(readResult.content, readExpected.content, "Model-visible output is unchanged");
const physicalRead = realpathSync(readDir);
assert.equal(readResult.isError, true, "`cat missing.ts` fails the chain");
const chainReads = [
  {
    path: join(physicalRead, ".agents/skills/demo/SKILL.md"),
    command: "cat",
    startLine: null,
    endLine: null,
    bytes: 14,
    lines: 2,
  },
  {
    path: join(physicalRead, "a.ts"),
    command: "sed",
    startLine: 2,
    endLine: 3,
    bytes: 10,
    lines: 2,
  },
  {
    path: join(physicalRead, "b.ts"),
    command: "cat",
    startLine: null,
    endLine: null,
    bytes: 4,
    lines: 1,
  },
];
assert.deepEqual(
  readResult.details.pivanInferredReads,
  { schemaVersion: 1, reads: chainReads },
  "A failed call keeps the reads its output shows",
);
const successCommand = readCommand.replace(" missing.ts", "");
const inferred = await tool.execute(
  "read-call-ok",
  { command: successCommand },
  new AbortController().signal,
  undefined,
  ctx,
);
assert.equal(inferred.details.pivanOrigin.toolCallId, "read-call-ok");
assert.deepEqual(inferred.details.pivanInferredReads, { schemaVersion: 1, reads: chainReads });
const git = (...args) =>
  assert.equal(
    spawnSync("git", ["-C", readDir, ...args], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Fixture",
        GIT_COMMITTER_NAME: "Fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.test",
        GIT_COMMITTER_EMAIL: "fixture@example.test",
      },
    }).status,
    0,
  );
git("init", "--quiet");
git("add", "a.ts");
git("commit", "--quiet", "-m", "fixture");
const mixedCommand =
  "cd 'read dir' && nl -ba a.ts | sed -n 1,2p; for f in ?.ts; do head -n 1 \"$f\"; done 2>/dev/null; git show HEAD:a.ts | tail -n 1; grep -q absent b.ts";
const mixedExpected = await baseline.execute(
  "mixed-baseline",
  { command: mixedCommand },
  new AbortController().signal,
  undefined,
  ctx,
);
const mixed = await tool.execute(
  "read-mixed",
  { command: mixedCommand },
  new AbortController().signal,
  undefined,
  ctx,
);
assert.deepEqual(mixed.content, mixedExpected.content, "Mixed output and status are unchanged");
assert.equal(mixed.isError, mixedExpected.isError);
assert.equal(mixed.isError, true, "The last `grep` finds nothing");
assert.deepEqual(
  mixed.details.pivanInferredReads?.reads.map((read) => [
    basename(read.path),
    read.command,
    read.bytes,
  ]),
  [
    ["a.ts", "nl", 22],
    ["a.ts", "head", 4],
    ["b.ts", "head", 4],
    ["a.ts", "git show", 5],
  ],
);
const savedParserRoot = process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT;
process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT = join(fixture, "missing-parser");
const noParser = await tool.execute(
  "read-no-parser",
  { command: successCommand },
  new AbortController().signal,
  undefined,
  ctx,
);
assert.deepEqual(noParser.content, inferred.content, "Missing parser fails open");
assert.equal(noParser.details.pivanInferredReads, undefined);
process.env.PIVAN_TOOL_BOUNDARY_PARSER_ROOT = savedParserRoot;
const privateCheck = await tool.execute(
  "private-env",
  {
    command:
      'printf "<%s:%s>" "${PIVAN_LOG_ORIGIN_RECEIPT-unset}" "${PIVAN_LOADED_SHELL_CONTEXT-unset}"',
  },
  new AbortController().signal,
  undefined,
  ctx,
);
assert.equal(
  privateCheck.content[0].text,
  "<unset:unset>",
  "Private correlation and any inherited load marker are removed for the top-level call",
);
const managedModule = join(repo, "tools/pivan-harness/managed_tools.py");
const adapterDir = join(fixture, "adapters");
mkdirSync(adapterDir);
const prepared = spawnSync(
  python,
  [
    "-I",
    "-B",
    "-c",
    "import runpy,sys; from pathlib import Path; m=runpy.run_path(sys.argv[1]); m['write_adapters'](Path(sys.argv[2]),Path(sys.argv[1]),sys.executable,Path(sys.argv[3]))",
    managedModule,
    adapterDir,
    join(fixture, "absent-managed"),
  ],
  { encoding: "utf8" },
);
assert.equal(prepared.status, 0, prepared.stderr);
process.env.PATH = `${adapterDir}:${process.env.PATH}`;
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "Fixture";
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = "fixture@example.test";
const gitCall = async (id, command, context = ctx) => {
  const result = await tool.execute(
    id,
    { command },
    new AbortController().signal,
    undefined,
    context,
  );
  assert.ok(!result.content[0]?.text.includes("exited with code"), result.content[0]?.text);
  return result;
};
process.env.PIVAN_GIT_PARENT_OPERATION = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
await gitCall(
  "setup|fc_init",
  "git init --quiet; printf 'authored bytes' > tracked; git add tracked; git commit --quiet -m fixture",
);
const operationRecords = () =>
  readdirSync(join(cwd, ".pivan-state-log/git-operations"))
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const id = name.slice(0, -5);
      const read = spawnSync(
        python,
        [
          "-I",
          "-B",
          "-c",
          "import runpy,sys,json; print(json.dumps(runpy.run_path(sys.argv[1])['read_operation'](sys.argv[2])))",
          managedModule,
          id,
        ],
        { encoding: "utf8" },
      );
      assert.equal(read.status, 0, read.stderr);
      const value = JSON.parse(read.stdout);
      assert.equal(value.availability, "available");
      return value.record;
    });
const index = join(cwd, ".git/index");
const beforeIndex = readFileSync(index);
await Promise.all(
  ["call_abc|fc_123", "call_def|fc_456"].map((id) =>
    gitCall(
      id,
      `git status --porcelain; git -c ${quote(`alias.inspect=!PATH=${quote(adapterDir)}:"$PATH" git status --porcelain`)} inspect`,
    ),
  ),
);
assert.deepEqual(readFileSync(index), beforeIndex);
assert.equal(readFileSync(join(cwd, "tracked"), "utf8"), "authored bytes");
const recorded = operationRecords();
assert.ok(
  recorded.every((record) => record.parentOperationId !== "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  "A new Pi invocation cannot inherit another operation's parent identity",
);
for (const id of ["call_abc|fc_123", "call_def|fc_456"]) {
  const calls = recorded.filter((record) => record.context.toolCallId === id);
  assert.ok(calls.length >= 2, "Each concurrent invocation retains its own context");
  assert.ok(
    calls.every(
      (record) =>
        record.context.sessionId === "actual-pi-session" &&
        record.lifecycle === "exited" &&
        record.exitCode === 0,
    ),
  );
}
assert.ok(
  recorded.some((record) => record.parentOperationId),
  "Actual adapter-routed nested child",
);
const invalidCtx = {
  ...ctx,
  sessionManager: { ...ctx.sessionManager, getSessionId: () => "invalid\nsession" },
};
const beforeInvalid = new Set(operationRecords().map((record) => record.operationId));
await gitCall("invalid\ncall", "git hash-object -- tracked", invalidCtx);
const invalidRecords = operationRecords().filter(
  (record) => !beforeInvalid.has(record.operationId),
);
assert.equal(invalidRecords.length, 1, "The context check requires a recorded operation");
assert.equal(invalidRecords[0].category, "hash-object");
assert.ok(!invalidRecords[0].context.sessionId && !invalidRecords[0].context.toolCallId);
const privateCapabilities = await gitCall(
  "capabilities|fc_789",
  'printf "<%s:%s:%s:%s:%s>" "${PIVAN_LOG_ORIGIN_RECEIPT-unset}" "${PIVAN_LOG_ORIGIN_INVOCATION-unset}" "${PIVAN_LOG_OWNER_WORKSPACE-unset}" "${PIVAN_LOG_ORIGIN_SESSION-unset}" "${PIVAN_LOG_ORIGIN_CALL-unset}"',
);
assert.equal(privateCapabilities.content[0].text, "<unset:unset:unset:unset:unset>");
const savedBashEnv = process.env.BASH_ENV;
delete process.env.BASH_ENV;
process.env.PIVAN_GIT_DIAGNOSTIC_SESSION = "stale-without-capture";
const uncaptured = await gitCall(
  "uncaptured|fc_123",
  'printf "<%s:%s:%s>" "$?" "${PIVAN_LOG_ORIGIN_RECEIPT-unset}" "${PIVAN_LOG_ORIGIN_INVOCATION-unset}"; git status --porcelain --untracked-files=no',
);
assert.equal(uncaptured.content[0].text, "<1:unset:unset>");
assert.equal(uncaptured.details?.pivanOrigin, undefined);
assert.ok(
  !operationRecords().some(
    (record) =>
      record.context.sessionId === "stale-without-capture" ||
      record.context.toolCallId === "uncaptured|fc_123",
  ),
);
delete process.env.PIVAN_GIT_DIAGNOSTIC_SESSION;
process.env.BASH_ENV = savedBashEnv;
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
  process.env.PIVAN_GIT_DIAGNOSTIC_SESSION = "stale-session";
  process.env.PIVAN_GIT_DIAGNOSTIC_CALL = "stale-call";
  await gitCall("unsupported|fc_123", "git status --porcelain");
  assert.ok(
    !operationRecords().some(
      (record) =>
        record.context.sessionId === "stale-session" || record.context.toolCallId === "stale-call",
    ),
  );
  delete process.env.PIVAN_GIT_DIAGNOSTIC_SESSION;
  delete process.env.PIVAN_GIT_DIAGNOSTIC_CALL;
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
  "PASS: production extension/native capture/actual Git reader, pipe IDs, concurrent/nested/absent context, capabilities, index integrity, prefix/status, late facts, inferred reads, abort/timeout, cleanup",
);
