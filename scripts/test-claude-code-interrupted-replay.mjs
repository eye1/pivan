// Behavior regression against the prepared, patched bundled extension.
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
const { prepareMessages, prepareFrames } = await createJiti(import.meta.url, {
  fsCache: false,
}).import(join(modules, "@earendil-works/pi-claude-code/src/transcript.ts"));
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
const system = { role: "system", content: "update", timestamp: 2 };
assert.deepEqual(
  prepare([user("go"), turn(["a"]), system, result("a")]).map((m) => m.role),
  ["user", "assistant", "toolResult", "system"],
);
console.log("PASS: orphan, aborted/error, partial parallel, paired and held-system replay");
