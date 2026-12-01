#!/usr/bin/env node
// Validate and compose a demo base mock with ordered overlays (T1896).
// Usage: node scripts/demo_mock_compose.mjs --base <file|-> [--overlay <file>]... --out <file>
//        node scripts/demo_mock_compose.mjs --check [<mock>...]
// `--base -` starts from an empty mock. Errors name the file and JSON path and
// exit 1 before anything is written, so an invalid mock refuses before launch.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync, renameSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { composeDemoMock, emptyDemoMock, DEMO_OVERLAY_MAX_BYTES, DemoMockError } = await import(
  join(repo, "src/demo/mockFormat.ts")
);

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

async function readMock(file) {
  // A committed base mock may be a typed TS module (default export: value or
  // function of the current time), so tsc checks it against service types.
  if (!file.endsWith(".ts")) return readJson(file);
  const input = readJson(file, false);
  const module = await import(resolve(file));
  const value = typeof module.default === "function" ? module.default(Date.now()) : module.default;
  return { source: input.source, value };
}

function readJson(file, parse = true) {
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    fail(`${file}: cannot read: ${error.code ?? error.message}`);
  }
  if (stat.isSymbolicLink()) fail(`${file}: symlinks are not accepted`);
  if (!stat.isFile()) fail(`${file}: not a regular file`);
  if (stat.size > DEMO_OVERLAY_MAX_BYTES)
    fail(`${file}: ${stat.size} bytes exceeds the ${DEMO_OVERLAY_MAX_BYTES}-byte limit`);
  const bytes = readFileSync(file);
  if (!parse)
    return { source: { name: file, sha256: createHash("sha256").update(bytes).digest("hex") } };
  try {
    return {
      source: { name: file, sha256: createHash("sha256").update(bytes).digest("hex") },
      value: JSON.parse(bytes.toString("utf8")),
    };
  } catch (error) {
    fail(`${file}: $: invalid JSON: ${error.message}`);
  }
}

function compose(base, overlays) {
  try {
    return composeDemoMock(base, overlays);
  } catch (error) {
    if (error instanceof DemoMockError) fail(error.message);
    throw error;
  }
}

const args = process.argv.slice(2);
if (args[0] === "--check") {
  const files = args.length > 1 ? args.slice(1) : defaultMocks();
  for (const file of files) compose(await readMock(file), []);
  console.log(`demo mocks valid: ${files.length}`);
  process.exit(0);
}

let base = null;
let out = null;
const overlays = [];
for (let index = 0; index < args.length; index += 2) {
  const [flag, value] = [args[index], args[index + 1]];
  if (!value) fail(`${flag} requires a value`);
  if (flag === "--base") base = value;
  else if (flag === "--overlay") overlays.push(value);
  else if (flag === "--out") out = value;
  else fail(`unknown option ${flag}`);
}
if (!base || !out) fail("--base and --out are required");

const baseInput =
  base === "-" ? { source: { name: "(empty)" }, value: emptyDemoMock() } : await readMock(base);
const overlayInputs = overlays.map((file) => readJson(file));
const mock = compose(baseInput, overlayInputs);
const identity = {
  base: base === "-" ? null : baseInput.source,
  overlays: overlayInputs.map((item) => item.source),
};
const pending = `${out}.pending`;
writeFileSync(pending, JSON.stringify({ identity, mock }) + "\n", { mode: 0o600 });
renameSync(pending, out);
console.log(JSON.stringify({ composed: out, ...identity }));

function defaultMocks() {
  const folder = join(repo, "demo/mocks");
  return readdirSync(folder)
    .filter((name) => /\.(json|ts)$/.test(name))
    .map((name) => join(folder, basename(name)));
}
