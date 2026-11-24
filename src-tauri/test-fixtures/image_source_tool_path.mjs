// Connected local fixture: native send/storage is real; Pi/model/tool execution is
// replaced by this deterministic driver. The production registered tool_call guard
// and source CLI task-scratch resolver are real. Never uses provider credentials.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  constants,
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const [repo, workspaceInput, taskInput, source, mode] = process.argv.slice(2);
const guided = mode === "--guided-evidence";
function componentSafe(path) {
  assert.ok(isAbsolute(path) && !path.split(sep).includes(".."), path);
  let current = parse(path).root;
  for (const part of path.slice(current.length).split(sep).filter(Boolean)) {
    current = join(current, part);
    assert.equal(lstatSync(current).isSymbolicLink(), false, current);
  }
  assert.equal(path, realpathSync(path));
}
function noFollowRead(path) {
  componentSafe(path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    assert.ok(fstatSync(fd).isFile());
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
const hash = (data) => createHash("sha256").update(data).digest("hex");
function verifyCopy(sourceBytes, path) {
  const bytes = noFollowRead(path);
  assert.equal(bytes.length, sourceBytes.length);
  assert.equal(hash(bytes), hash(sourceBytes));
  return bytes;
}
// macOS /var aliases /private/var; the CLI canonicalizes workspace identity.
const workspace = realpathSync(workspaceInput);
const task = realpathSync(taskInput);
process.env.PIVAN_WORKSPACE_ROOT = workspace;
process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG = join(workspace, "guard.json");
writeFileSync(
  process.env.PIVAN_TOOL_BOUNDARY_GUARD_CONFIG,
  JSON.stringify({ schemaVersion: 1, enabled: true, mode: "baseline" }),
);
const { default: guard } = await import(
  pathToFileURL(join(repo, "src/piExtensions/pivanToolBoundaryGuard.ts"))
);
let onToolCall;
guard({
  on: (name, handler) => {
    if (name === "tool_call") onToolCall = handler;
  },
});
const admitted = async (toolName, input, effect) => {
  const decision = await onToolCall({ toolName, input }, { cwd: workspace });
  assert.notEqual(decision?.block, true, JSON.stringify(decision));
  return effect();
};
assert.equal(
  (
    await onToolCall(
      { toolName: "read", input: { path: "/Users/other/Documents" } },
      { cwd: workspace },
    )
  ).block,
  true,
);
const result = await admitted(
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
        ...(guided ? ["--category", "evidence"] : []),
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
assert.equal(
  realpathSync(scratch),
  realpathSync(join(workspace, "tmp/E0005/T0001", ...(guided ? ["evidence"] : []))),
);
componentSafe(scratch);
const root = join(scratch, "input-images");
await admitted("bash", { command: `mkdir ${JSON.stringify(root)}` }, () => mkdirSync(root));
const destination = join(root, "submitted-01.png");
componentSafe(source);
componentSafe(root);
assert.equal(realpathSync(dirname(destination)), realpathSync(root));
assert.ok(resolve(destination).startsWith(`${realpathSync(root)}${sep}`));
const bytes = await admitted("read", { path: source }, () => noFollowRead(source));
assert.ok(bytes.length > 0 && bytes.length <= 50 * 1024 * 1024);
await admitted("write", { path: destination }, () =>
  writeFileSync(destination, bytes, { flag: "wx" }),
);
const retained = await admitted("read", { path: destination }, () =>
  verifyCopy(bytes, destination),
);
assert.equal(hash(retained), hash(bytes));
assert.equal(retained.length, bytes.length);
assert.throws(() => writeFileSync(destination, Buffer.from("overwrite"), { flag: "wx" }), {
  code: "EEXIST",
});
assert.deepEqual(readFileSync(destination), bytes);
// Fixture-only adversarial recipe checks, never a production retention executor.
const negative = join(scratch, "negative-fixtures");
mkdirSync(negative);
for (const [label, target] of [
  ["inside", root],
  ["outside", dirname(source)],
]) {
  const alias = join(negative, label);
  symlinkSync(target, alias);
  assert.throws(() =>
    componentSafe(join(alias, label === "inside" ? "submitted-01.png" : source.split(sep).at(-1))),
  );
  unlinkSync(alias);
}
const final = join(negative, "final.png");
symlinkSync(source, final);
assert.throws(() => noFollowRead(final));
assert.throws(() => writeFileSync(final, bytes, { flag: "wx" }), { code: "EEXIST" });
assert.throws(() => componentSafe(`${root}/../input-images/submitted-01.png`));
const corrupt = join(negative, "corrupt.png");
const damaged = Buffer.from(bytes);
damaged[0] ^= 1;
writeFileSync(corrupt, damaged, { flag: "wx" });
assert.throws(() => verifyCopy(bytes, corrupt));
writeFileSync(corrupt, Buffer.from("short"));
assert.throws(() => verifyCopy(bytes, corrupt));
assert.deepEqual(noFollowRead(source), bytes);
assert.deepEqual(verifyCopy(bytes, destination), bytes);
const collision = join(negative, "existing.png");
writeFileSync(collision, Buffer.from("foreign bytes"), { flag: "wx" });
assert.throws(() => writeFileSync(collision, bytes, { flag: "wx" }), { code: "EEXIST" });
assert.equal(readFileSync(collision).toString(), "foreign bytes");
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
    resolver: guided ? "source CLI task-scratch --category evidence" : "source CLI task-scratch",
    strictComponents: true,
    negativeCases:
      "ancestor inside/escape, final link, traversal, collisions, size/hash corruption refused",
    simulatedRetention: true,
    ignored: true,
    untracked: true,
  }),
);
