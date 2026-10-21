// Connected local fixture: native send/storage is real; Pi/model/tool execution is
// replaced by this deterministic driver. The production registered tool_call guard
// and source CLI task-scratch resolver are real. Never uses provider credentials.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const [repo, workspaceInput, taskInput, source] = process.argv.slice(2);
// macOS /var aliases /private/var; the CLI canonicalizes workspace identity.
const workspace = realpathSync(workspaceInput);
const task = realpathSync(taskInput);
process.env.PIVAN_WORKSPACE_ROOT = workspace;
process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG = join(workspace, "guard.json");
writeFileSync(process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG, JSON.stringify({ enabled: true }));
const { default: guard } = await import(
  pathToFileURL(join(repo, "src/piExtensions/pivanToolBoundaryGuard.ts"))
);
let onToolCall;
guard({
  on: (name, handler) => {
    if (name === "tool_call") onToolCall = handler;
  },
});
const admitted = (toolName, input, effect) => {
  const decision = onToolCall({ toolName, input }, { cwd: workspace });
  assert.notEqual(decision?.block, true, JSON.stringify(decision));
  return effect();
};
assert.equal(
  onToolCall({ toolName: "read", input: { path: "/Users" } }, { cwd: workspace }).block,
  true,
);
const result = admitted(
  "bash",
  { command: `pivan-harness task-scratch path ${JSON.stringify(task)} --create` },
  () =>
    spawnSync(
      "python3",
      [
        join(repo, "tools/pivan-harness/cli.py"),
        "--workspace",
        workspace,
        "task-scratch",
        "path",
        task,
        "--create",
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PIVAN_WORKSPACE_ROOT: workspace },
      },
    ),
);
assert.equal(result.status, 0, result.stderr);
const scratch = result.stdout.trim();
assert.equal(realpathSync(scratch), realpathSync(join(workspace, "tmp/E0005/T0001")));
const root = join(scratch, "input-images");
admitted("bash", { command: `mkdir ${JSON.stringify(root)}` }, () => mkdirSync(root));
const destination = join(root, "submitted-01.png");
assert.equal(lstatSync(source).isSymbolicLink(), false);
assert.equal(lstatSync(root).isSymbolicLink(), false);
assert.equal(realpathSync(dirname(destination)), realpathSync(root));
assert.ok(resolve(destination).startsWith(`${realpathSync(root)}${sep}`));
const bytes = admitted("read", { path: source }, () => readFileSync(source));
assert.ok(bytes.length > 0);
admitted("write", { path: destination }, () => writeFileSync(destination, bytes, { flag: "wx" }));
const retained = admitted("read", { path: destination }, () => readFileSync(destination));
const hash = (data) => createHash("sha256").update(data).digest("hex");
assert.equal(hash(retained), hash(bytes));
assert.equal(retained.length, bytes.length);
assert.throws(() => writeFileSync(destination, Buffer.from("overwrite"), { flag: "wx" }), {
  code: "EEXIST",
});
assert.deepEqual(readFileSync(destination), bytes);
const link = relative(task, destination);
assert.equal(realpathSync(resolve(task, link)), realpathSync(destination));
const ignored = spawnSync("git", ["-C", workspace, "check-ignore", "--quiet", destination]);
assert.equal(ignored.status, 0);
const tracked = spawnSync("git", ["-C", workspace, "ls-files", "--error-unmatch", destination]);
assert.notEqual(tracked.status, 0);
assert.equal(existsSync(join(task, "content")), false);
console.log(
  JSON.stringify({
    destination,
    link,
    byteSize: bytes.length,
    sha256: hash(bytes),
    guard: "registered tool_call read/write/bash allowed; /Users denied",
    resolver: "source CLI task-scratch",
    ignored: true,
    untracked: true,
  }),
);
