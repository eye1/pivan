import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";

export async function smokeModelRefresh({ root, cli, extension }) {
  mkdirSync(root);
  const config = join(root, "models.json");
  const requests = [];
  let release;
  let markRequest;
  const arrived = new Promise((resolve) => {
    markRequest = resolve;
  });
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.flushHeaders();
    await new Promise((resolve) => {
      release = resolve;
      markRequest();
    });
    const response = {
      id: "fixture",
      object: "chat.completion.chunk",
      created: 1,
      model: "second",
      choices: [{ index: 0, delta: { content: "Fixture reply" }, finish_reason: "stop" }],
    };
    res.end(`data: ${JSON.stringify(response)}\n\ndata: [DONE]\n\n`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const save = (...ids) =>
    writeFileSync(
      config,
      JSON.stringify({
        providers: {
          fixture: {
            api: "openai-completions",
            baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
            apiKey: "fixture",
            models: ids.map((id) => ({ id, name: id, contextWindow: 32000, maxTokens: 1024 })),
          },
        },
      }),
    );
  save("first");
  writeFileSync(
    join(root, "settings.json"),
    JSON.stringify({
      defaultProvider: "fixture",
      defaultModel: "first",
      retry: { enabled: false },
      cacheWarming: "off",
    }),
  );
  const child = spawn(
    process.execPath,
    [cli, "--mode", "rpc", "--no-extensions", "--extension", extension, "--no-session"],
    {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        HOME: root,
        PI_CODING_AGENT_DIR: root,
        PI_OFFLINE: "1",
        PI_SKIP_VERSION_CHECK: "1",
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const watchdog = setTimeout(() => child.kill("SIGKILL"), 60_000);
  const exited = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  const pending = new Set();
  const records = [];
  lines.on("line", (line) => {
    const event = JSON.parse(line);
    records.push(event);
    for (const accept of pending) accept(event);
  });
  function waitFor(match, label) {
    const existing = records.find(match);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(accept);
        reject(new Error(`RPC deadline: ${label}`));
      }, 12_000);
      function accept(event) {
        if (!match(event)) return;
        clearTimeout(timer);
        pending.delete(accept);
        resolve(event);
      }
      pending.add(accept);
    });
  }
  let sequence = 0;
  function call(type, data = {}) {
    const id = `model-fixture-${++sequence}`;
    child.stdin.write(`${JSON.stringify({ id, type, ...data })}\n`);
    return waitFor((event) => event.type === "response" && event.id === id, type);
  }
  const models = async () =>
    (await call("get_available_models")).data.models
      .filter((model) => model.provider === "fixture")
      .map((model) => model.id);
  async function reload(stage, expected) {
    const key = `pivan-reload-models-${stage}`;
    const handled = await call("prompt", { message: `/pivan-reload-models ${key}` });
    assert.equal(handled.data.disposition, "handled");
    const outcome = await waitFor((event) => event.statusKey === key, stage);
    assert.equal(outcome.statusText, expected);
  }
  try {
    const { data } = await call("get_commands");
    assert(
      data.commands.some(
        (command) =>
          command.name === "pivan-reload-models" &&
          command.source === "extension" &&
          command.sourceInfo.path === extension,
      ),
    );
    assert.deepEqual(await models(), ["first"]);
    const baseline = (await call("get_messages")).data.messages;
    save("first", "second");
    await reload("idle", "ok");
    assert.deepEqual(await models(), ["first", "second"]);
    assert.equal(
      (await call("set_model", { provider: "fixture", modelId: "second" })).success,
      true,
    );
    assert.deepEqual((await call("get_messages")).data.messages, baseline);
    assert.equal(requests.length, 0);

    const original = "Only this reaches the model";
    assert.equal((await call("prompt", { message: original })).success, true);
    await Promise.race([
      arrived,
      exited.then(() => {
        throw new Error("Fixture Pi exited before its turn streamed");
      }),
    ]);
    save("first", "third");
    await reload("busy", "ok");
    const busy = (await call("get_state")).data;
    assert.equal(busy.isStreaming, true);
    assert.equal(busy.model.id, "second", "refresh must not choose a fallback for a removed model");
    assert.deepEqual(await models(), ["first", "third"]);
    assert.equal(
      (await call("set_model", { provider: "fixture", modelId: "third" })).success,
      true,
    );
    writeFileSync(config, "{");
    await reload("bad-config", "failed");
    release();
    await waitFor((event) => event.type === "agent_end", "original turn finished");
    const { messages } = (await call("get_messages")).data;
    assert.deepEqual(
      messages
        .filter((message) => message.role === "user")
        .map((message) => message.content[0].text),
      [original],
    );
    assert(
      messages.some(
        (message) =>
          message.role === "assistant" &&
          message.content.some((part) => part.text === "Fixture reply"),
      ),
    );
    assert.equal(requests.length, 1);
    assert.equal(requests[0].model, "second");
    assert.equal((await call("get_state")).data.model.id, "third");
  } finally {
    release?.();
    child.stdin.end();
    server.closeAllConnections();
    server.close();
    const [code] = await exited;
    clearTimeout(watchdog);
    assert.equal(code, 0);
  }
}
