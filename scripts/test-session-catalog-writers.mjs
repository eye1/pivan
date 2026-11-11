// Actual independent Node writers over the same catalog, never a provider process.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const script = fileURLToPath(import.meta.url);
const repo = resolve(dirname(script), "..");
if (process.argv[2] === "--writer") {
  const index = Number(process.argv[3]);
  const { publishSession } = await import(
    pathToFileURL(join(repo, "src/piExtensions/pivanSessionCatalog.ts"))
  );
  const sm = {
    getSessionFile: () => join(process.env.HOME, `authored-${index}.jsonl`),
    getSessionId: () => "duplicate-header",
    getCwd: () => "/authored/workspace",
  };
  publishSession(sm, `fallback ${index}`, `initial ${index}`);
  process.stdout.write("ready\n");
  await new Promise((resolve) => process.stdin.once("data", resolve));
  for (let generation = 0; generation < 100; generation++) {
    publishSession(sm, `fallback ${index}`, `writer ${index} generation ${generation} Ω`);
  }
  process.stdin.destroy();
} else {
  assert(process.argv[2], "Usage: test-session-catalog-writers.mjs <fresh-task-scratch-child>");
  const fixture = resolve(process.argv[2]);
  assert(!existsSync(fixture), "fresh fixture required");
  mkdirSync(fixture, { recursive: true });
  const writers = [];
  let active = 0;
  for (let index = 0; index < 8; index++) {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", script, "--writer", String(index)],
      {
        cwd: repo,
        env: { PATH: process.env.PATH, HOME: fixture },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    active++;
    let stderr = "";
    child.stderr.on("data", (data) => {
      stderr += data;
    });
    const ready = new Promise((resolve, reject) => {
      child.stdout.once("data", (data) =>
        data.toString().trim() === "ready"
          ? resolve()
          : reject(new Error("unexpected writer output")),
      );
      child.once("error", reject);
    });
    const done = new Promise((resolve, reject) =>
      child.once("exit", (code) => {
        active--;
        code === 0
          ? resolve()
          : reject(new Error(`writer ${index}: ${code}; ${stderr.slice(-1000)}`));
      }),
    );
    writers.push({ child, ready, done });
  }
  const deadline = setTimeout(() => {
    for (const { child } of writers) child.kill("SIGKILL");
  }, 30000);
  try {
    await Promise.all(writers.map((writer) => writer.ready));
    for (const { child } of writers) child.stdin.end("go\n");
    let samples = 0;
    const root = join(fixture, ".pi/agent/pivan-session-catalog-v1/records");
    while (active > 0) {
      for (const file of readdirSync(root).filter((name) => name.endsWith(".json"))) {
        const record = JSON.parse(readFileSync(join(root, file), "utf8"));
        assert.equal(record.schemaVersion, 1);
        assert.equal(record.sessionId, "duplicate-header");
        const index = Number(/authored-(\d+)\.jsonl$/.exec(record.path)?.[1]);
        assert(Number.isInteger(index));
        assert(
          record.name === `initial ${index}` ||
            record.name.startsWith(`writer ${index} generation `),
        );
        samples++;
      }
      await new Promise(setImmediate);
    }
    await Promise.all(writers.map((writer) => writer.done));
    const files = readdirSync(root);
    assert.equal(files.length, writers.length, "no temp or unrelated-clobber loss");
    for (const file of files)
      assert(JSON.parse(readFileSync(join(root, file), "utf8")).name.endsWith("generation 99 Ω"));
    console.log(
      JSON.stringify(
        {
          result: "passed",
          writers: writers.length,
          replacements: 800,
          completeRecordSamples: samples,
          duplicateHeaderIdsRemainDistinct: true,
          missedWriteDeliveryGuaranteed: false,
          fixture,
        },
        null,
        2,
      ),
    );
  } finally {
    clearTimeout(deadline);
  }
}
