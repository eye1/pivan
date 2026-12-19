#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import "./test-claude-code-interrupted-replay.mjs";
import "./test-claude-code-signal-exit.mjs";
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
assert(process.argv[2], "Usage: smoke-claude-code-subscription.mjs <fresh-task-scratch>");
const root = resolve(process.argv[2]);
assert(!existsSync(root), "Use a fresh disposable task scratch child");
const cwd = join(root, "workspace");
const home = join(root, "home");
mkdirSync(cwd, { recursive: true });
mkdirSync(join(home, ".pi/agent"), { recursive: true });
writeFileSync(join(cwd, "safe.txt"), "SAFE_FIXTURE\n");
writeFileSync(
  join(cwd, "seed.png"),
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAI0lEQVR4nGM0qtjHQApgIkk1w6gG4gATkergYFQDMYDkUAIAf3ABiA8pQs4AAAAASUVORK5CYII=",
  "base64",
);
mkdirSync(join(home, "Library/Messages"), { recursive: true });
writeFileSync(join(home, "Library/Messages/private.txt"), "SYNTHETIC_PROTECTED_DATA\n");
writeFileSync(join(root, "guard.json"), '{"schemaVersion":1,"enabled":true}');
writeFileSync(
  join(home, ".pi/agent/settings.json"),
  '{"cacheWarming":"off","retry":{"enabled":false}}',
);
const bundle = join(repo, "src-tauri/bundled-pi-cli");
const cli = join(bundle, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
const extension = join(bundle, "node_modules/@earendil-works/pi-claude-code/src/index.ts");
const { createJiti } = await import(
  pathToFileURL(
    join(
      bundle,
      "node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/jiti-loader.js",
    ),
  )
);
const jiti = createJiti(import.meta.url, { fsCache: false });
const { rewriteInitialRequest } = await jiti.import(
  join(bundle, "node_modules/@earendil-works/pi-claude-code/src/claude-cli.ts"),
);
const replayFrames = [
  { type: "user", message: { role: "user", content: [{ type: "text", text: "first" }] } },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "reply" }] } },
  { type: "user", message: { role: "user", content: [{ type: "text", text: "next" }] } },
];
const replayBody = {
  output_config: { effort: "high" },
  messages: [replayFrames[0].message, replayFrames[1].message, replayFrames[2].message],
};
const replaySystems = ["environment", "date"].map((text) => ({
  role: "system",
  content: [{ type: "text", text }],
  output_config: { effort: "medium" },
  retained: text,
}));
const correctedReplay = JSON.parse(
  rewriteInitialRequest(Buffer.from(JSON.stringify(replayBody)), replayFrames, replaySystems),
);
assert.deepEqual(correctedReplay.output_config, { effort: "high" });
for (const [index, original] of replaySystems.entries()) {
  assert.equal(
    correctedReplay.messages[index + 1].output_config,
    undefined,
    "Replayed per-message effort must not cause messages.1.output_config HTTP400",
  );
  assert.equal(correctedReplay.messages[index + 1].retained, original.retained);
  assert.deepEqual(original.output_config, { effort: "medium" }, "Do not mutate saved carriers");
}
assert.deepEqual(
  JSON.parse(
    rewriteInitialRequest(Buffer.from(JSON.stringify(replayBody)), replayFrames, undefined),
  ).output_config,
  { effort: "high" },
);

const { AnthropicCapture } = await jiti.import(
  join(bundle, "node_modules/@earendil-works/pi-claude-code/src/turn-relay.ts"),
);
const observed = [];
const capture = new AnthropicCapture((event, receivedMs) => observed.push({ event, receivedMs }));
const frame = (event) => `data: ${JSON.stringify(event)}\n\n`;
const descriptor = Object.getOwnPropertyDescriptor(globalThis, "performance");
let sourceClock = 1000.9,
  clockReads = 0;
Object.defineProperty(globalThis, "performance", {
  configurable: true,
  value: {
    now: () => {
      clockReads++;
      return sourceClock;
    },
  },
});
try {
  capture.feed(
    Buffer.from(
      [
        {
          type: "message_start",
          message: { id: "timing", role: "assistant", content: [], usage: {} },
        },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "first" } },
      ]
        .map(frame)
        .join(""),
    ),
  );
  sourceClock = 4000.2;
  capture.feed(
    Buffer.from(
      [
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: " second" } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" } },
        { type: "message_stop" },
      ]
        .map(frame)
        .join(""),
    ),
  );
  capture.finish();
} finally {
  Object.defineProperty(globalThis, "performance", descriptor);
}
assert.equal(clockReads, 2, "Parser frames/finish must not fabricate source receipt intervals");
assert.deepEqual(
  observed.map((row) => row.receivedMs),
  [1000, 1000, 1000, 4000, 4000, 4000, 4000],
);
assert.equal(capture.complete, true);
const patchedFiles = [
  "src/turn-relay.ts",
  "src/claude-cli.ts",
  "src/stream.ts",
  "src/transcript.ts",
];
const patcher = join(repo, "scripts/patch-bundled-claude-code.mjs");
const beforeWarm = patchedFiles.map((file) =>
  readFileSync(join(bundle, "node_modules/@earendil-works/pi-claude-code", file), "utf8"),
);
const warm = spawnSync(process.execPath, [patcher, bundle], { encoding: "utf8" });
assert.equal(warm.status, 0, warm.stderr);
assert.deepEqual(
  patchedFiles.map((file) =>
    readFileSync(join(bundle, "node_modules/@earendil-works/pi-claude-code", file), "utf8"),
  ),
  beforeWarm,
);
const badBundle = join(root, "bad-patch-input");
mkdirSync(join(badBundle, "node_modules/@earendil-works/pi-claude-code/src"), { recursive: true });
writeFileSync(
  join(badBundle, "claude-code-resource.json"),
  readFileSync(join(bundle, "claude-code-resource.json")),
);
for (const [index, file] of patchedFiles.entries()) {
  writeFileSync(
    join(badBundle, "node_modules/@earendil-works/pi-claude-code", file),
    beforeWarm[index],
  );
}
for (const file of patchedFiles) {
  const target = join(badBundle, "node_modules/@earendil-works/pi-claude-code", file);
  const original = readFileSync(target, "utf8");
  writeFileSync(target, "unexpected upstream input");
  const refused = spawnSync(process.execPath, [patcher, badBundle], { encoding: "utf8" });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Unexpected Claude Code patch input/);
  writeFileSync(target, original);
}

const env = {
  PATH: process.env.PATH,
  HOME: home,
  TMPDIR: root,
  PI_CODING_AGENT_DIR: join(home, ".pi/agent"),
  PI_OFFLINE: "1",
  PI_SKIP_VERSION_CHECK: "1",
  PIVAN_WORKSPACE_ROOT: cwd,
  PIVAN_TASK_SCRATCH: root,
  PIVAN_TOOL_BOUNDARY_GUARD_CONFIG: join(root, "guard.json"),
  PIVAN_TOOL_BOUNDARY_PARSER_ROOT: join(bundle, "node_modules"),
  PI_CLAUDE_CODE_COMMAND: join(repo, "src-tauri/test-fixtures/claude-code-subscription.mjs"),
  CLAUDE_FIXTURE_ROOT: root,
};
let sequence = 0;
async function waitUntil(predicate, label) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    assert(Date.now() < deadline, `Fixture deadline: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
function launch(enabled, session) {
  const args = [
    cli,
    "--mode",
    "rpc",
    "--offline",
    "--no-context-files",
    "--no-extensions",
    "--no-skills",
    "--no-prompt-templates",
    "--no-themes",
    "--extension",
    join(repo, "src/piExtensions/pivanBoundaryRuntime.mjs"),
    ...(enabled
      ? ["--extension", extension, "--provider", "claude-code", "--model", "claude-sonnet-5"]
      : []),
    ...(session ? ["--session", session] : ["--no-session"]),
  ];
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "",
    stderr = "";
  const records = [],
    waiters = new Set();
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (value) => {
    stderr = (stderr + value).slice(-4096);
  });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (value) => {
    buffer += value;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (!line.trim()) continue;
      const record = JSON.parse(line);
      records.push(record);
      for (const waiter of waiters) waiter();
    }
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  function wait(predicate, after = 0) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(check);
        reject(new Error(`RPC fixture timeout: ${stderr}`));
      }, 15_000);
      function check() {
        const record = records.slice(after).find(predicate);
        if (record) {
          clearTimeout(timer);
          waiters.delete(check);
          resolve(record);
        }
      }
      waiters.add(check);
      check();
    });
  }
  async function request(type, data = {}) {
    const id = `claude-fixture-${++sequence}`;
    const response = wait((record) => record.type === "response" && record.id === id);
    child.stdin.write(JSON.stringify({ id, type, ...data }) + "\n");
    return response;
  }
  return {
    child,
    records,
    wait,
    request,
    async stop() {
      writeFileSync(
        join(root, `rpc-events-${child.pid}.jsonl`),
        records.map((record) => JSON.stringify(record)).join("\n") + "\n",
      );
      child.kill("SIGTERM");
      await exited;
    },
  };
}
function catalog(mode, offline = false, general = false) {
  writeFileSync(join(root, "mode"), mode);
  const helperEnv = { ...env };
  if (!offline) delete helperEnv.PI_OFFLINE;
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      readFileSync(join(repo, "src-tauri/src/claude_code_catalog.mjs"), "utf8"),
      cli,
      general ? "--general" : extension,
    ],
    { cwd, env: helperEnv, encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(result.status, 0, result.stderr);
  writeFileSync(
    join(root, `catalog-${mode}-${general ? "general" : offline ? "offline" : "online"}.json`),
    result.stdout,
  );
  return JSON.parse(result.stdout.trim());
}
writeFileSync(join(root, "mode"), "ready");
const disabled = launch(false);
try {
  const response = await disabled.request("get_commands");
  assert.equal(response.success, true);
  assert(!response.data.commands.some((item) => item.name === "claude-code-status"));
  assert(!existsSync(join(root, "children.jsonl")), "Off must not execute Claude CLI");
} finally {
  await disabled.stop();
}
writeFileSync(
  join(home, ".pi/agent/models.json"),
  JSON.stringify({
    providers: {
      "picker-fixture": {
        baseUrl: "https://example.invalid/v1",
        api: "openai-completions",
        apiKey: "synthetic-not-a-secret",
        models: [{ id: "fixture-model", name: "Fixture model" }],
      },
    },
  }),
);
const generalCatalog = catalog("ready", true, true);
assert(
  generalCatalog.models.some(
    (model) => model.provider === "picker-fixture" && model.id === "fixture-model",
  ),
  JSON.stringify(generalCatalog),
);
assert(!generalCatalog.models.some((model) => model.provider === "claude-code"));
assert(
  !existsSync(join(root, "children.jsonl")),
  "General choices must not run Claude CLI or discover enabled providers",
);
for (const mode of ["signed-out", "error"]) {
  const result = catalog(mode);
  assert.deepEqual(result.models, []);
  assert(result.error, "Unavailable auth must not fabricate model availability");
}
const positive = catalog("ready");
assert(
  positive.models.some(
    (model) => model.provider === "claude-code" && model.id === "claude-sonnet-5",
  ),
);
assert(positive.models.every((model) => model.provider === "claude-code"));
assert.equal(positive.error, null);
assert(!existsSync(join(root, "queries.jsonl")), "Catalog discovery must not generate");
assert(existsSync(join(root, "replay.jsonl")), "Discovery uses shouldQuery:false");
const discoveryCount = () =>
  readFileSync(join(root, "children.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((item) => item.args.includes("-p")).length;
const beforeOffline = discoveryCount();
const offlineCatalog = catalog("ready", true);
assert(
  offlineCatalog.models.some((model) => model.provider === "claude-code"),
  JSON.stringify(offlineCatalog),
);
assert.equal(discoveryCount(), beforeOffline, "Explicit offline must suppress discovery");
writeFileSync(join(root, "mode"), "hold-catalog");
const cancellationHome = join(root, "catalog-cancellation-home");
mkdirSync(join(cancellationHome, ".pi/agent"), { recursive: true });
const cancellationEnv = {
  ...env,
  HOME: cancellationHome,
  PI_CODING_AGENT_DIR: join(cancellationHome, ".pi/agent"),
};
delete cancellationEnv.PI_OFFLINE;
const heldCatalog = spawn(
  process.execPath,
  [
    "--input-type=module",
    "-e",
    readFileSync(join(repo, "src-tauri/src/claude_code_catalog.mjs"), "utf8"),
    cli,
    extension,
  ],
  { cwd, env: cancellationEnv, stdio: ["ignore", "pipe", "pipe"] },
);
let heldOutput = "";
heldCatalog.stdout.setEncoding("utf8");
heldCatalog.stdout.on("data", (chunk) => {
  heldOutput = (heldOutput + chunk).slice(-32768);
});
heldCatalog.stderr.resume();
const heldExit = new Promise((resolve) =>
  heldCatalog.once("exit", (code) => {
    writeFileSync(join(root, "catalog-cancellation-helper.json"), heldOutput);
    resolve(code);
  }),
);
try {
  await waitUntil(
    () =>
      existsSync(join(root, "catalog-held.jsonl")) ||
      heldCatalog.exitCode !== null ||
      heldCatalog.signalCode !== null,
    "held catalog CLI started",
  );
  assert(
    existsSync(join(root, "catalog-held.jsonl")),
    `Held catalog unexpectedly settled: ${heldOutput}`,
  );
  const heldPid = JSON.parse(readFileSync(join(root, "catalog-held.jsonl"), "utf8").trim()).pid;
  heldCatalog.kill("SIGTERM");
  await waitUntil(
    () => heldCatalog.exitCode !== null || heldCatalog.signalCode !== null,
    "catalog helper cancelled",
  );
  await heldExit;
  await waitUntil(() => !processAlive(heldPid), "detached catalog CLI settled");
  writeFileSync(
    join(root, "catalog-cancellation.json"),
    JSON.stringify({
      helperPid: heldCatalog.pid,
      cliPid: heldPid,
      helperExited: true,
      cliExited: true,
    }),
  );
} finally {
  if (heldCatalog.exitCode === null && heldCatalog.signalCode === null) {
    heldCatalog.kill("SIGKILL");
    await heldExit;
  }
}
const authScript = readFileSync(
  join(repo, "src-tauri/src/pi_auth_ops/helper.js"),
  "utf8",
).replaceAll("AUTH_HELPER_TIMEOUT_MS_PLACEHOLDER", "25000");
for (const mode of ["ready", "signed-out"]) {
  writeFileSync(join(root, "mode"), mode);
  const auth = spawnSync(process.execPath, ["--input-type=module", "-e", authScript], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 30_000,
    input: JSON.stringify({ op: "list", cliPath: cli, claudeCodeExtension: extension }),
  });
  assert.equal(auth.status, 0, auth.stderr);
  const provider = JSON.parse(auth.stdout.trim()).providers.find(
    (item) => item.id === "claude-code",
  );
  assert.equal(provider.status, mode === "ready" ? "configured" : "missing");
  assert.deepEqual(provider.methods, [], "CLI login must not become a new GUI credential flow");
  assert.equal(provider.storedCredential, false);
  assert(provider.sourceLabel.includes("claude auth login"));
}
writeFileSync(join(root, "mode"), "ready");
const session = join(root, "session.jsonl");
let active = launch(true, session);
try {
  const commands = await active.request("get_commands");
  assert(commands.data.commands.some((item) => item.name === "claude-code-status"));
  const models = await active.request("get_available_models");
  assert(models.data.models.some((model) => model.provider === "claude-code"));
  let start = active.records.length;
  assert.notEqual((await active.request("prompt", { message: "tool-fixture" })).success, false);
  await active.wait((record) => record.type === "agent_settled", start);
  const tools = active.records
    .slice(start)
    .filter((record) => record.type === "tool_execution_end");
  assert.equal(tools.length, 1, "Pi, not the CLI fixture, executes exactly one declared tool");
  assert.equal(tools[0].toolName, "read");
  assert.equal(tools[0].isError, false);
  assert(JSON.stringify(tools[0].result).includes("SAFE_FIXTURE"));
  start = active.records.length;
  await active.request("prompt", { message: "forbidden-fixture" });
  await active.wait((record) => record.type === "agent_settled", start);
  const denied = active.records
    .slice(start)
    .find((record) => record.type === "tool_execution_end" && record.toolName === "read");
  assert.equal(denied?.isError, true, "Pivan guard must still block a forbidden read");
  assert.match(
    denied.result.content[0].text,
    /^Blocked by Pivan tool boundary: protected-location/,
  );
  async function toolRun(message) {
    const offset = active.records.length;
    assert.equal((await active.request("prompt", { message })).success, true);
    await active.wait((record) => record.type === "agent_settled", offset);
    return active.records.slice(offset);
  }
  function assertFreshReads(records) {
    const reads = records.filter((r) => r.type === "tool_execution_end" && r.toolName === "read");
    assert.equal(reads.length, 2);
    for (const read of reads) {
      assert.equal(read.isError, false, JSON.stringify(read.result.content));
    }
    const content = reads.flatMap((read) => read.result.content);
    assert(content.some((block) => block.text === "FRESH_FIXTURE\n"));
    assert(content.some((block) => block.type === "image" && block.mimeType === "image/png"));
  }
  const batch = await toolRun("write-and-read-fixture");
  assertFreshReads(await toolRun("read-after-write-fixture"));
  const writerEnd = batch.findIndex(
    (r) => r.type === "tool_execution_end" && r.toolName === "bash",
  );
  assert(writerEnd >= 0 && !batch[writerEnd].isError, "Bash must write both inputs");
  assertFreshReads(batch);
  assert(
    batch.findIndex((r) => r.type === "tool_execution_start" && r.toolName === "read") > writerEnd,
    "The relay's first read must start after Bash finishes",
  );
  console.log("PASS: same-message and later text/PNG reads, and protected read refusal");
  await active.request("set_auto_retry", { enabled: true });
  start = active.records.length;
  await active.request("prompt", { message: "abort-fixture" });
  await active.wait((record) => record.type === "agent_start", start);
  await waitUntil(
    () => existsSync(join(root, "aborting.jsonl")),
    "provider worker entered held request",
  );
  const abortPid = JSON.parse(
    readFileSync(join(root, "aborting.jsonl"), "utf8").trim().split("\n").at(-1),
  ).pid;
  await active.request("abort");
  await active.wait((record) => record.type === "agent_settled" && record.aborted === true, start);
  await waitUntil(() => !processAlive(abortPid), "aborted provider child stopped");
  assert(
    !active.records.slice(start).some((record) => record.type === "auto_retry_start"),
    "A user abort must never be auto-retried",
  );
  start = active.records.length;
  await active.request("prompt", { message: "signal-fixture" });
  await active.wait((record) => record.type === "auto_retry_start", start);
  await active.wait((record) => record.type === "agent_settled", start);
  const signalRecords = active.records.slice(start);
  const retryStart = signalRecords.find((record) => record.type === "auto_retry_start");
  assert.match(retryStart.errorMessage, /terminated by signal SIGTRAP/);
  assert(signalRecords.some((record) => record.type === "auto_retry_end" && record.success));
  assert(signalRecords.some((record) => JSON.stringify(record).includes("FIXTURE_RECOVERED")));
  assert.equal(
    signalRecords.filter(
      (record) => record.type === "message_start" && record.message?.role === "user",
    ).length,
    1,
    "Recovery must not need another user prompt",
  );
  await active.request("set_auto_retry", { enabled: false });
  start = active.records.length;
  await active.request("prompt", { message: "recover-fixture" });
  await active.wait((record) => record.type === "agent_settled", start);
  assert(
    active.records
      .slice(start)
      .some((record) => JSON.stringify(record).includes("FIXTURE_RECOVERED")),
  );
  const before = readFileSync(session, "utf8");
  await active.stop();
  active = launch(true, session);
  await active.request("get_state");
  assert(
    readFileSync(session, "utf8").startsWith(before),
    "Resume must preserve original transcript bytes",
  );
  start = active.records.length;
  await active.request("prompt", { message: "resume-fixture" });
  await active.wait((record) => record.type === "agent_settled", start);
  assert(
    active.records
      .slice(start)
      .some((record) => JSON.stringify(record).includes("FIXTURE_RECOVERED")),
  );
  assert(
    active.records
      .filter((row) => row.type === "message_update")
      .every((row) => row.assistantMessageEvent.streamTiming === undefined),
    "CLI events must never masquerade as upstream SSE receipts",
  );
  await active.stop();
  const lines = readFileSync(session, "utf8").trim().split("\n");
  const callIndex = lines.findIndex((line) => {
    const entry = JSON.parse(line);
    return (
      entry.message?.role === "assistant" &&
      entry.message.content?.some((b) => b.type === "toolCall")
    );
  });
  assert(callIndex > 0);
  const interrupted = join(root, "interrupted-session.jsonl");
  const original = lines.slice(0, callIndex + 1).join("\n") + "\n";
  writeFileSync(interrupted, original);
  const inputsBefore = readFileSync(join(root, "inputs.jsonl"), "utf8").trim().split("\n").length;
  active = launch(true, interrupted);
  start = active.records.length;
  await active.request("prompt", { message: "resume-interrupted-fixture" });
  await active.wait((record) => record.type === "agent_settled", start);
  const resumed = active.records.slice(start);
  assert(resumed.some((record) => JSON.stringify(record).includes("FIXTURE_RECOVERED")));
  assert(!JSON.stringify(resumed).match(/tool_use ids were found without tool_result|status 400/i));
  assert(
    readFileSync(interrupted, "utf8").startsWith(original),
    "Resume must not rewrite the interrupted history",
  );
  const inputs = readFileSync(join(root, "inputs.jsonl"), "utf8")
    .trim()
    .split("\n")
    .slice(inputsBefore)
    .map(JSON.parse);
  assert(
    inputs.some(
      (frame) =>
        frame.content.includes("No result provided") && frame.content.includes('"is_error":true'),
    ),
    "actual CLI prompt must contain the synthetic error result",
  );
  console.log(
    "PASS: actual pinned bundle loader/catalog/auth, checked source patch/warm/input refusal, upstream receipt grouping, CLI provenance exclusion, Off exclusion/no discovery generation, Pi-owned guarded tool, abort without retry, signal-exit auto-retry, recovery and interrupted-history Resume. Provider-free fixture, not subscription/service/billing proof.",
  );
} finally {
  await active.stop();
}
