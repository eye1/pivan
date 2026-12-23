import assert from "node:assert/strict";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const modules = join(repo, "src-tauri/bundled-pi-cli/node_modules");
const { createJiti } = await import(
  pathToFileURL(
    join(modules, "@earendil-works/pi-coding-agent/dist/core/extensions/jiti-loader.js"),
  )
);
const jiti = createJiti(import.meta.url, { fsCache: false });
const { prepareMessages, prepareFrames, prepareNativeTranscript } = await jiti.import(
  join(modules, "@earendil-works/pi-claude-code/src/transcript.ts"),
);
const { rewriteInitialRequest } = await jiti.import(
  join(modules, "@earendil-works/pi-claude-code/src/claude-cli.ts"),
);
const model = { id: "sonnet", api: "claude-code", provider: "claude-code", input: ["text"] };
const user = (text) => ({ role: "user", content: text, timestamp: 1 });
const call = (id) => ({ type: "toolCall", id, name: "read", arguments: { path: "a" } });
const turn = (ids, stopReason = "toolUse") => ({
  role: "assistant",
  api: model.api,
  provider: model.provider,
  model: model.id,
  content: ids.map(call),
  stopReason,
  timestamp: 1,
});
const result = (id) => ({
  role: "toolResult",
  toolCallId: id,
  toolName: "read",
  content: [{ type: "text", text: "ok" }],
  isError: false,
  timestamp: 1,
});
const prepare = (messages) => prepareMessages(messages, model);
const orphan = prepare([user("go"), turn(["orphan"])]);
assert.equal(orphan.at(-1).toolCallId, "orphan");
assert.equal(orphan.at(-1).isError, true);
assert.equal(orphan.at(-1).content[0].text, "No result provided");
for (const reason of ["aborted", "error"]) {
  assert.deepEqual(
    prepare([user("go"), turn([reason], reason), user("continue")]).map((m) => m.role),
    ["user", "user"],
  );
}
const partial = prepare([user("go"), turn(["a", "b"]), result("a"), user("continue")]);
assert.deepEqual(
  partial.map((m) => m.role),
  ["user", "assistant", "toolResult", "toolResult", "user"],
);
assert.equal(partial[2].isError, false);
assert.equal(partial[3].toolCallId, "b");
assert.equal(partial[3].isError, true);
const frames = prepareFrames(partial);
const afterCall = frames.findIndex((frame) => frame.type === "assistant") + 1;
assert.deepEqual(
  frames[afterCall].message.content.slice(0, 2).map((b) => b.tool_use_id),
  ["a", "b"],
);
const paired = [user("go"), turn(["a"]), result("a"), user("continue")];
assert.equal(JSON.stringify(prepare(paired)), JSON.stringify(paired));
assert.equal(JSON.stringify(prepareFrames(prepare(paired))), JSON.stringify(prepareFrames(paired)));
const update = { role: "system", content: "held system update", timestamp: 2 };
const initialSystem = {
  role: "system",
  content: "initial instructions",
  toolsAdded: [{ name: "read", description: "Read a fixture", parameters: { type: "object" } }],
  timestamp: 0,
};
const nextAssistant = {
  ...turn([], "stop"),
  content: [{ type: "text", text: "next assistant" }],
};
const isUpdate = (message) =>
  message.role === "system" &&
  message.content.some((block) => block.type === "text" && block.text === update.content);

function assertHeldSystemRequest(request, partialResults, hasNextAssistant) {
  const messages = JSON.parse(request).messages;
  const updates = messages.flatMap((message, index) => (isUpdate(message) ? [index] : []));
  assert.equal(updates.length, 1, "The serialized request must retain the system update");
  const toolResults = messages.flatMap((message, index) =>
    message.content
      .filter((block) => block.type === "tool_result")
      .map((block) => [block.tool_use_id, block.is_error, index]),
  );
  assert.deepEqual(
    toolResults.map(([id, isError]) => [id, isError]),
    [
      ["a", false],
      ["b", partialResults],
    ],
  );
  assert(
    toolResults.every(([, , index]) => index < updates[0]),
    "Every tool result must precede the system update in the serialized request",
  );
  if (hasNextAssistant) {
    const next = messages.findIndex(
      (message) =>
        message.role === "assistant" &&
        message.content.some((block) => block.text === "next assistant"),
    );
    assert(updates[0] < next, "The system update must precede the next assistant turn");
  } else {
    assert.equal(updates[0], messages.length - 1, "The system update must be at the tail");
  }
}

for (const partialResults of [false, true]) {
  for (const hasNextAssistant of [false, true]) {
    const messages = prepare([
      initialSystem,
      user("go"),
      turn(["a", "b"]),
      result("a"),
      update,
      ...(partialResults ? [] : [result("b")]),
      ...(hasNextAssistant ? [nextAssistant, user("continue")] : []),
    ]);
    const native = prepareNativeTranscript(messages, true);
    const frames = prepareFrames(messages);
    const encoded = rewriteInitialRequest(
      Buffer.from(JSON.stringify({ messages: frames.map((frame) => frame.message) })),
      frames,
      undefined,
      native.systemInjections,
    );
    assertHeldSystemRequest(encoded, partialResults, hasNextAssistant);

    const outOfOrder = JSON.parse(encoded);
    const [displaced] = outOfOrder.messages.splice(outOfOrder.messages.findIndex(isUpdate), 1);
    const lastResult = outOfOrder.messages.findLastIndex((message) =>
      message.content.some((block) => block.type === "tool_result"),
    );
    outOfOrder.messages.splice(lastResult, 0, displaced);
    assert.throws(
      () => assertHeldSystemRequest(JSON.stringify(outOfOrder), partialResults, hasNextAssistant),
      /Every tool result must precede the system update/,
    );
  }
}
console.log("PASS: orphan, aborted/error, partial parallel, paired and held-system replay");
