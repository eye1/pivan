#!/usr/bin/env node
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
const root = process.env.CLAUDE_FIXTURE_ROOT;
assert(root, "Explicit disposable fixture root required");
appendFileSync(
  `${root}/children.jsonl`,
  JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }) + "\n",
);
const mode = readFileSync(`${root}/mode`, "utf8").trim();
const ready = mode === "ready" || mode === "hold-catalog";
if (process.argv.includes("auth")) {
  const output =
    mode === "error"
      ? "synthetic malformed status"
      : JSON.stringify({
          loggedIn: ready,
          subscriptionType: ready ? "fixture" : undefined,
        });
  await new Promise((resolve) => process.stdout.write(`${output}\n`, resolve));
  process.exitCode = mode === "error" ? 2 : ready ? 0 : 1;
}
const frames = process.argv.includes("auth")
  ? []
  : createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of frames) {
  const frame = JSON.parse(line);
  if (frame.type === "control_request") {
    assert.equal(frame.request.subtype, "initialize");
    console.log(
      JSON.stringify({
        type: "control_response",
        response: {
          subtype: "success",
          request_id: frame.request_id,
          response: {
            models: [
              {
                value: "sonnet",
                resolvedModel: "claude-sonnet-5",
                displayName: "Sonnet fixture",
                description: "Synthetic model",
              },
              {
                value: "opus-5-6",
                resolvedModel: "claude-opus-5-6",
                displayName: "Opus 5.6 fixture",
                description: "Synthetic model",
              },
              {
                value: "sonnet-5-6",
                resolvedModel: "claude-sonnet-5-6",
                displayName: "Sonnet 5.6 fixture",
                description: "Synthetic model",
              },
            ],
          },
        },
      }),
    );
    continue;
  }
  if (frame.shouldQuery === false) {
    if (mode === "hold-catalog") {
      appendFileSync(`${root}/catalog-held.jsonl`, JSON.stringify({ pid: process.pid }) + "\n");
      await new Promise(() => {});
    }
    appendFileSync(
      `${root}/replay.jsonl`,
      JSON.stringify({ type: frame.type, noGeneration: true }) + "\n",
    );
    console.log(JSON.stringify({ type: "result", num_turns: 0, is_error: false }));
    continue;
  }
  if (frame.type !== "user") continue;
  const contentText = JSON.stringify(frame.message?.content ?? "");
  appendFileSync(
    `${root}/inputs.jsonl`,
    JSON.stringify({ type: frame.type, content: contentText.slice(0, 240) }) + "\n",
  );
  const latestText = Array.isArray(frame.message?.content)
    ? (frame.message.content.filter((block) => block.type === "text").at(-1)?.text ?? "")
    : String(frame.message?.content ?? "");
  if (latestText.includes("abort-fixture")) {
    appendFileSync(`${root}/aborting.jsonl`, JSON.stringify({ pid: process.pid }) + "\n");
    continue;
  }
  if (latestText.includes("signal-fixture") && !existsSync(`${root}/signal-killed`)) {
    appendFileSync(`${root}/signal-killed`, "SIGTRAP\n");
    process.kill(process.pid, "SIGTRAP");
    await new Promise(() => {});
  }
  appendFileSync(`${root}/queries.jsonl`, JSON.stringify({ type: frame.type }) + "\n");
  const toolUse = (id, name, input) => ({
    type: "tool_use",
    id: `fixture-tool-${id}`,
    name: `mcp__pi__${name}`,
    input,
  });
  const freshReads = (suffix) => [
    toolUse(`fresh-text-${suffix}`, "read", { path: "fresh.txt" }),
    toolUse(`fresh-image-${suffix}`, "read", { path: "fresh.png" }),
  ];
  const forbidden = latestText.includes("forbidden-fixture");
  let blocks;
  if (latestText === "write-and-read-fixture") {
    blocks = [
      toolUse("fresh-write", "bash", {
        command: "sleep 0.2 && printf 'FRESH_FIXTURE\\n' > fresh.txt && cp seed.png fresh.png",
      }),
      ...freshReads("batch"),
    ];
  } else if (latestText === "read-after-write-fixture") {
    blocks = freshReads("later");
  } else if (forbidden || latestText.includes("tool-fixture")) {
    blocks = [
      toolUse(forbidden ? "forbidden" : "read", "read", {
        path: forbidden
          ? `${root}/home/Library/Messages/private.txt`
          : `${root}/workspace/safe.txt`,
      }),
    ];
  } else {
    blocks = [{ type: "text", text: "FIXTURE_RECOVERED" }];
  }
  const tool = blocks[0].type === "tool_use";
  const usage = { input_tokens: 3, output_tokens: 1 };
  console.log(
    JSON.stringify({
      type: "stream_event",
      event: {
        type: "message_start",
        message: { id: "fixture-message", role: "assistant", content: [], usage },
      },
    }),
  );
  for (const [index, block] of blocks.entries()) {
    for (const event of [
      {
        type: "content_block_start",
        index,
        content_block: tool ? { ...block, input: {} } : { type: "text", text: "" },
      },
      {
        type: "content_block_delta",
        index,
        delta: tool
          ? { type: "input_json_delta", partial_json: JSON.stringify(block.input) }
          : { type: "text_delta", text: block.text },
      },
      { type: "content_block_stop", index },
    ]) {
      console.log(JSON.stringify({ type: "stream_event", event }));
    }
  }
  console.log(
    JSON.stringify({
      type: "stream_event",
      event: {
        type: "message_delta",
        delta: { stop_reason: tool ? "tool_use" : "end_turn" },
        usage,
      },
    }),
  );
  console.log(JSON.stringify({ type: "stream_event", event: { type: "message_stop" } }));
  console.log(
    JSON.stringify({
      type: "assistant",
      message: {
        id: "fixture-message",
        role: "assistant",
        content: blocks,
        stop_reason: tool ? "tool_use" : "end_turn",
        usage,
      },
    }),
  );
  console.log(
    JSON.stringify({
      type: "result",
      subtype: tool ? "error_max_turns" : "success",
      is_error: tool,
      usage,
    }),
  );
}
