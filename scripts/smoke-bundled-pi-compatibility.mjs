#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { mock } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { smokeModelRefresh } from "./smoke-bundled-pi-model-refresh.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
assert(process.argv[2], "Usage: smoke-bundled-pi-compatibility.mjs <fresh-scratch> [pi-package]");
const fixture = resolve(process.argv[2]);
assert(!existsSync(fixture), "Use a fresh task-owned scratch child; never overwrite existing data");
const piRoot = process.argv[3]
  ? resolve(process.argv[3])
  : join(repo, "src-tauri/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent");
const expected = JSON.parse(readFileSync(join(repo, "src-tauri/bundled-pi-cli/package.json")))
  .dependencies["@earendil-works/pi-coding-agent"];
assert.equal(JSON.parse(readFileSync(join(piRoot, "package.json"))).version, expected);
const home = join(fixture, "home");
const agentDir = join(home, ".pi/agent");
const cwd = join(fixture, "workspace with spaces");
mkdirSync(agentDir, { recursive: true });
mkdirSync(join(cwd, ".git"), { recursive: true });
const env = {
  PATH: process.env.PATH,
  HOME: home,
  PI_CODING_AGENT_DIR: agentDir,
  PI_OFFLINE: "1",
  PI_SKIP_VERSION_CHECK: "1",
  NODE_COMPILE_CACHE: join(fixture, "compile-cache"),
  PIVAN_WORKSPACE_ROOT: cwd,
  PIVAN_TOOL_BOUNDARY_GUARD_CONFIG: join(fixture, "guard.json"),
};
Object.assign(process.env, env);
const guard = join(repo, "src/piExtensions/pivanToolBoundaryGuard.ts");
const skills = join(repo, "src-tauri/harness-skills");
const catalog = join(repo, "src/piExtensions/pivanSessionCatalog.ts");
const toolWording = join(repo, "src/piExtensions/pivanToolPromptWording.ts");
const catalogEvents = join(fixture, "catalog-events.jsonl");
const fixtureExtension = join(fixture, "catalog-fixture.ts");
writeFileSync(
  fixtureExtension,
  `import { appendFileSync } from 'node:fs';
export default function(pi) {
  pi.registerCommand('catalog-name', {handler: async (args) => { pi.setSessionName(args); }});
  pi.on('session_start', (event, ctx) => { appendFileSync(${JSON.stringify(catalogEvents)}, JSON.stringify({reason:event.reason,path:ctx.sessionManager.getSessionFile(),id:ctx.sessionManager.getSessionId(),tools:pi.getAllTools().map(t=>t.name),active:pi.getActiveTools()})+'\\n'); });
}`,
);
function catalogRecord(path) {
  const key = createHash("sha256").update(path).digest("hex");
  return JSON.parse(
    readFileSync(join(agentDir, "pivan-session-catalog-v1/records", `${key}.json`), "utf8"),
  );
}
const { createEventBus, SessionManager } = await import(
  pathToFileURL(join(piRoot, "dist/index.js"))
);
const { loadExtensions } = await import(
  pathToFileURL(join(piRoot, "dist/core/extensions/loader.js"))
);
const { ExtensionRunner } = await import(
  pathToFileURL(join(piRoot, "dist/core/extensions/runner.js"))
);
const { CacheWarmer } = await import(pathToFileURL(join(piRoot, "dist/core/cache-warmer.js")));
const { buildSystemPromptSections, diffSystemPromptSections } = await import(
  pathToFileURL(join(piRoot, "dist/core/system-prompt.js"))
);
const loaded = await loadExtensions([guard, toolWording], cwd, createEventBus());
assert.deepEqual(loaded.errors, []);
assert.equal(loaded.extensions.length, 2);
const runner = new ExtensionRunner(
  loaded.extensions,
  loaded.runtime,
  cwd,
  SessionManager.inMemory(cwd),
  {},
);
const errors = [];
runner.onError((error) => errors.push(error));
assert(runner.hasHandlers("tool_call"));
assert(runner.hasHandlers("cache_warming_decision"));
for (const input of [{ path: "/Users/other/Documents" }, { path: `${home}/Library/Messages` }]) {
  assert.equal(
    (
      await runner.emitToolCall({
        type: "tool_call",
        toolName: "read",
        toolCallId: "blocked",
        input,
      })
    )?.block,
    true,
  );
}
assert.equal(
  await runner.emitToolCall({
    type: "tool_call",
    toolName: "read",
    toolCallId: "allowed",
    input: { path: join(cwd, "safe.txt") },
  }),
  undefined,
);

const { createReadTool } = await import(pathToFileURL(join(piRoot, "dist/core/tools/read.js")));
const { createWriteTool } = await import(pathToFileURL(join(piRoot, "dist/core/tools/write.js")));
writeFileSync(
  env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG,
  '{"schemaVersion":1,"enabled":true,"mode":"strict"}',
);
async function allowedFileTool(tool, input) {
  const toolCallId = `allowed-${tool.name}`;
  assert.equal(
    await runner.emitToolCall({ type: "tool_call", toolName: tool.name, toolCallId, input }),
    undefined,
  );
  return tool.execute(toolCallId, input);
}
const literalPath = "@snapshot\u202fPM.txt";
await allowedFileTool(createWriteTool(cwd), { path: literalPath, content: "literal payload" });
assert.equal(readFileSync(join(cwd, literalPath), "utf8"), "literal payload");
assert(!existsSync(join(cwd, "snapshot PM.txt")));
const fallback = await allowedFileTool(createReadTool(cwd), { path: "@snapshot PM.txt" });
assert.equal(fallback.content[0].text, "literal payload");

const settings = join(agentDir, "settings.json");
const model = {
  id: "offline-fixture",
  name: "Offline fixture",
  provider: "fixture",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:1",
  reasoning: false,
  input: ["text"],
  contextWindow: 1000000,
  maxTokens: 1024,
  promptCache: { short: 300 },
  cost: { input: 20, output: 20, cacheRead: 0.1, cacheWrite: 20 },
};
const warmingCases = [
  undefined,
  "{",
  "null",
  "{}",
  '{"cacheWarming":"off"}',
  '{"cacheWarming":true}',
  '{"cacheWarming":"streaming"}',
  '{"cacheWarming":"idle"}',
];
for (const contents of warmingCases) {
  if (existsSync(settings)) unlinkSync(settings);
  if (contents !== undefined) writeFileSync(settings, contents);
  writeFileSync(env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG, '{"schemaVersion":1,"enabled":false}');
  const optedIn = contents?.includes('"streaming"') || contents?.includes('"idle"');
  for (const phase of ["streaming", "idle"]) {
    let requests = 0;
    let decisions = 0;
    const warmer = new CacheWarmer(
      {
        streamSimple() {
          requests++;
          return { result: async () => ({ stopReason: "error" }) };
        },
      },
      {
        getBranch: () => [
          {
            type: "message",
            message: { role: "assistant", usage: { input: 100000, cacheRead: 0, cacheWrite: 0 } },
          },
        ],
      },
      () => phase,
      async (event) => {
        decisions++;
        assert.equal(event.action, "warm", "positive economics must reach the extension veto");
        return runner.emitCacheWarmingDecision(event);
      },
    );
    mock.timers.enable({ apis: ["Date", "setTimeout"] });
    try {
      warmer.start({ model, context: { messages: [] }, options: {} }, () => true);
      if (phase === "idle") warmer.onAgentSettled();
      mock.timers.tick(270000);
      await new Promise(setImmediate);
      assert.equal(decisions, 1);
      assert.equal(requests, optedIn ? 1 : 0, `${contents}: ${phase}`);
    } finally {
      warmer.cancel();
      mock.timers.reset();
    }
  }
  if (contents !== undefined) assert.equal(readFileSync(settings, "utf8"), contents);
}
const selectedTools = ["read", "bash", "edit", "write"];
const baseOptions = { cwd, selectedTools, toolSnippets: {}, toolGuidelines: {} };
for (const tool of selectedTools) {
  const module = await import(pathToFileURL(join(piRoot, `dist/core/tools/${tool}.js`)));
  const contribution = module[`${tool}ToolSystemPromptContribution`];
  baseOptions.toolSnippets[tool] = contribution.snippet;
  baseOptions.toolGuidelines[tool] = contribution.guidelines;
}
const baseSections = buildSystemPromptSections(baseOptions);
const promptSections = [];
for (const enabled of [true, false]) {
  writeFileSync(
    env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG,
    JSON.stringify({ schemaVersion: 1, enabled }),
  );
  const { messages, systemPromptOptions } = await runner.emitBeforeAgentStart(
    { kind: "user", prompt: "Offline tool wording check", images: [] },
    baseOptions,
  );
  assert.deepEqual(messages, []);
  assert.equal(systemPromptOptions.forceSystemPrompt, undefined);
  const sections = buildSystemPromptSections(systemPromptOptions);
  for (const absent of [
    "Use read to examine files instead of cat or sed.",
    "Use edit for targeted changes",
    "Use write only for new files or complete rewrites.",
  ])
    assert(!sections.rules.includes(absent), absent);
  for (const kept of [
    "Use bash for file operations like ls, rg, find",
    "When using edit, batch changes to one file in a single call.",
    "write creates or overwrites a whole file.",
  ])
    assert(sections.rules.split("\n").includes(`- ${kept}`), kept);
  promptSections.push(sections);
}
assert.deepEqual(diffSystemPromptSections(baseSections, promptSections[0]), {
  rules: promptSections[0].rules,
});
assert.equal(diffSystemPromptSections(promptSections[0], promptSections[1]), undefined);
assert.deepEqual(errors, []);

const savedSettings = JSON.stringify({
  defaultProvider: "unavailable-fixture",
  defaultModel: "missing",
  defaultThinkingLevel: "high",
  defaultProjectTrust: "never",
});
writeFileSync(settings, savedSettings);
writeFileSync(env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG, '{"schemaVersion":1,"enabled":true}');
const sentinel = join(fixture, "discovered-extension-ran");
mkdirSync(join(agentDir, "extensions"), { recursive: true });
writeFileSync(
  join(agentDir, "extensions/unwanted.ts"),
  `import { writeFileSync } from "node:fs"; export default function () { writeFileSync(${JSON.stringify(sentinel)}, "bad"); }`,
);
const sessionPath = join(agentDir, "sessions/imported/old-v3.jsonl");
mkdirSync(dirname(sessionPath), { recursive: true });
const cwdKey = realpathSync(cwd)
  .replace(/^\/+/, "")
  .replace(/[/\\:]/g, "-");
const defaultSessionDir = join(agentDir, "sessions", `--${cwdKey}--`);
assert(!existsSync(defaultSessionDir));
const text = "legacy Unicode \u2028 still one record \u2029 Ω";
const oldLines = [
  { type: "session", version: 3, id: "t1438-old-v3", timestamp: "2026-01-01T00:00:00Z", cwd },
  {
    type: "message",
    id: "old-user",
    parentId: null,
    timestamp: "2026-01-01T00:00:01Z",
    message: { role: "user", content: text, timestamp: 1767225601000 },
  },
  {
    type: "message",
    id: "old-answer",
    parentId: "old-user",
    timestamp: "2026-01-01T00:00:02Z",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Original answer" }],
      api: "openai-completions",
      provider: "fixture",
      model: "old",
      stopReason: "stop",
      timestamp: 1767225602000,
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
  },
];
const oldBytes = oldLines.map((line) => JSON.stringify(line)).join("\n") + "\n";
writeFileSync(sessionPath, oldBytes);
const child = spawn(
  process.execPath,
  [
    join(piRoot, "dist/bundle/cli.js"),
    "--mode",
    "rpc",
    "--no-extensions",
    "--extension",
    guard,
    "--extension",
    catalog,
    "--extension",
    toolWording,
    "--extension",
    fixtureExtension,
    "--extension",
    skills,
    "--session",
    sessionPath,
  ],
  { cwd, env, stdio: ["pipe", "pipe", "pipe"] },
);
let buffer = "";
let stderr = "";
let sequence = 0;
const pending = new Map();
const records = [];
child.stdout.setEncoding("utf8");
child.stderr.setEncoding("utf8");
child.stderr.on("data", (data) => {
  stderr += data;
});
child.stdout.on("data", (data) => {
  buffer += data;
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).replace(/\r$/, "");
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    const event = JSON.parse(line);
    records.push(event);
    if (event.type === "response" && pending.has(event.id)) {
      const { resolve, timer } = pending.get(event.id);
      clearTimeout(timer);
      pending.delete(event.id);
      resolve(event);
    }
  }
});
const exited = new Promise((resolve) =>
  child.once("exit", (code, signal) => resolve({ code, signal })),
);
function request(type, data = {}) {
  const id = `compat-${++sequence}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`RPC deadline: ${type}; ${stderr.slice(-1000)}`));
    }, 20000);
    pending.set(id, { resolve, timer });
    child.stdin.write(JSON.stringify({ id, type, ...data }) + "\r\n");
  });
}
try {
  const state = await request("get_state");
  assert.equal(state.success, true);
  assert.equal(state.data.sessionId, "t1438-old-v3");
  assert.equal(state.data.sessionFile, sessionPath);
  assert.equal(state.data.isStreaming, false);
  const idleSteer = "Fixture advisory notice queued while Pi is idle";
  assert.equal((await request("steer", { message: idleSteer })).data.disposition, "queued");
  const queuedIdle = await request("get_state");
  assert.equal(queuedIdle.data.isStreaming, false);
  assert.equal(queuedIdle.data.pendingMessageCount, 1);
  assert(!records.some(({ type }) => type === "agent_start"));
  assert.deepEqual((await request("clear_queue")).data.steering, [idleSteer]);
  assert(
    !existsSync(defaultSessionDir),
    "opening another folder does not create the default folder",
  );
  assert.equal(catalogRecord(sessionPath).sessionId, "t1438-old-v3");
  assert.equal(catalogRecord(sessionPath).fallback, text);
  assert.equal((await request("set_session_name", { name: "RPC catalog Ω []" })).success, true);
  assert.equal(catalogRecord(sessionPath).name, "RPC catalog Ω []");
  assert.equal(
    (await request("prompt", { message: "/catalog-name Extension catalog Ω" })).success,
    true,
  );
  assert.equal(catalogRecord(sessionPath).name, "Extension catalog Ω");
  assert.equal((await request("prompt", { message: "/catalog-name " })).success, true);
  assert.equal(catalogRecord(sessionPath).name, null, "clear never revives an old name");
  const messages = await request("get_messages");
  assert.equal(messages.success, true);
  assert(messages.data.messages.some((message) => message.content === text));
  const commands = await request("get_commands");
  assert.equal(commands.success, true);
  assert(commands.data.commands.some((command) => command.name === "skill:task"));
  const invalid = await request("set_model", {
    provider: "unavailable-fixture",
    modelId: "missing",
  });
  assert.equal(invalid.success, false);
  assert.equal(invalid.command, "set_model");
  assert.equal(typeof invalid.error, "string");
  const unknown = await request("t1438_unknown_command");
  assert.equal(unknown.success, false);
  const abort = await request("abort");
  assert.equal(abort.success, true);
  assert.equal((await request("get_state")).success, true);
  assert.equal(readFileSync(settings, "utf8"), savedSettings);
  assert(
    readFileSync(sessionPath, "utf8").startsWith(oldBytes),
    "raw history remains an unchanged prefix",
  );
  assert(!existsSync(sentinel), "discovered executable extensions stay disabled");
  assert.equal((await request("fork", { entryId: "old-user" })).success, true);
  const fork = (await request("get_state")).data;
  assert.notEqual(fork.sessionId, state.data.sessionId);
  assert.notEqual(fork.sessionFile, sessionPath);
  assert.equal(dirname(fork.sessionFile), defaultSessionDir);
  assert.equal(catalogRecord(fork.sessionFile).sessionId, fork.sessionId);
  assert.equal((await request("set_session_name", { name: "Fork catalog Ω" })).success, true);
  assert.equal(catalogRecord(fork.sessionFile).name, "Fork catalog Ω");
  assert.equal(catalogRecord(sessionPath).name, null, "fork naming cannot overwrite its parent");
  assert.equal((await request("switch_session", { sessionPath })).success, true);
  assert.equal(catalogRecord(sessionPath).sessionId, "t1438-old-v3");
  assert.equal((await request("clone")).success, true);
  const clone = (await request("get_state")).data;
  assert.equal(dirname(clone.sessionFile), defaultSessionDir);
  assert.notEqual(clone.sessionId, state.data.sessionId);
  assert(existsSync(clone.sessionFile), "clone persists the source history");
  assert.equal(catalogRecord(clone.sessionFile).sessionId, clone.sessionId);
  assert.equal((await request("switch_session", { sessionPath })).success, true);
  assert.equal((await request("new_session")).success, true);
  const fresh = (await request("get_state")).data;
  assert.equal(dirname(fresh.sessionFile), defaultSessionDir);
  assert.equal(catalogRecord(fresh.sessionFile).sessionId, fresh.sessionId);
  const lifecycle = readFileSync(catalogEvents, "utf8").trim().split("\n").map(JSON.parse);
  for (const reason of ["startup", "fork", "resume", "new"])
    assert(
      lifecycle.some((event) => event.reason === reason),
      reason,
    );
  for (const event of lifecycle) {
    for (const tool of selectedTools)
      assert(event.tools.includes(tool) && event.active.includes(tool), tool);
    assert(!event.tools.includes("generate_image"), "image tool absent after rollback");
    assert(!event.active.includes("generate_image"), "image tool not active after rollback");
    for (const builtin of ["codemode", "tool_search"])
      assert(!event.tools.includes(builtin), `${builtin} remains disabled`);
  }
  assert(
    !records.some((event) => event.type === "agent_start"),
    "read-only commands never start a paid run",
  );
} finally {
  child.stdin.end();
  const deadline = setTimeout(() => child.kill("SIGKILL"), 5000);
  const exit = await exited;
  clearTimeout(deadline);
  for (const { timer } of pending.values()) clearTimeout(timer);
  assert.equal(exit.code, 0, `CLI shutdown: ${JSON.stringify(exit)}; ${stderr.slice(-1000)}`);
}
await smokeModelRefresh({
  root: join(fixture, "model-refresh"),
  cli: join(piRoot, "dist/bundle/cli.js"),
  extension: join(repo, "src/piExtensions/pivanReloadModels.ts"),
});
console.log(
  JSON.stringify(
    {
      result: "passed",
      piVersion: expected,
      fixture,
      guard: "actual loader/runner; inert denial, literal write and fallback read through Pi tools",
      toolWording:
        "actual runner: rules-only change, no second patch with boundary guard off, default tools stay active",
      cacheWarming: "streaming/idle veto before dispatch; explicit choices preserved",
      rpc: "actual CLI, v3 resume, CRLF/Unicode, correlated failures, explicit skills, discovery disabled",
      catalog:
        "actual startup/resume/fork/clone/new hooks, default-folder destinations, RPC and extension rename, explicit clear and identity isolation; no transcript discovery reads",
      modelRefresh:
        "real Pi and local synthetic provider; reload and select idle/busy, failure signal, unchanged transcript and turn",
      liveProvider: false,
    },
    null,
    2,
  ),
);
