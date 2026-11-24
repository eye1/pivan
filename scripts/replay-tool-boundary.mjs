#!/usr/bin/env node
// Explicit local manifest only. Recorded strings never become executable input.
import { readFileSync, writeFileSync, openSync, writeSync, closeSync, existsSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (args.length !== 4 || args[0] !== "--manifest" || args[2] !== "--output") {
  console.error(
    "Usage: node scripts/replay-tool-boundary.mjs --manifest <explicit-local-manifest.json> --output <new-local-report.json>",
  );
  process.exit(2);
}
let correlationFd;
try {
  if (existsSync(resolve(args[3]))) throw new Error("report already exists");
  const bytes = readFileSync(resolve(args[1]));
  if (bytes.length > 128 * 1024) throw new Error("manifest limit");
  const manifest = JSON.parse(bytes.toString("utf8"));
  const modules = join(repo, "src-tauri/bundled-pi-cli/node_modules");
  const jitiRoot = join(modules, "@earendil-works/pi-coding-agent/node_modules/jiti");
  if (JSON.parse(readFileSync(join(jitiRoot, "package.json"))).version !== "2.7.0")
    throw new Error("loader version");
  const { createJiti } = await import(pathToFileURL(join(jitiRoot, "lib/jiti.mjs")));
  const loader = createJiti(import.meta.url, { moduleCache: false });
  const { replayManifest, replayBlockedCalls } = await loader.import(
    join(repo, "src/piExtensions/toolBoundaryReplay.ts"),
  );
  correlationFd = openSync(`${resolve(args[3])}.correlations.jsonl`, "wx", 0o600);
  const correlate = (record) => writeSync(correlationFd, JSON.stringify(record) + "\n");
  let report;
  if (manifest.blockedCallIndexFile) {
    if (manifest.baselineContextProvenance !== "declared-reconstruction-not-contemporaneous")
      throw new Error("indexed context provenance");
    const indexBytes = readFileSync(resolve(manifest.blockedCallIndexFile));
    if (indexBytes.length > 2 * 1024 * 1024) throw new Error("index limit");
    report = await replayBlockedCalls(
      JSON.parse(indexBytes),
      {
        sourceRoot: manifest.sourceRoot,
        roots: manifest.baselineRoots,
        cwd: manifest.cwd,
        baselineVersion: manifest.baselineVersion,
        proposedVersion: manifest.proposedVersion,
      },
      modules,
      correlate,
    );
  } else report = await replayManifest(manifest, modules, correlate);
  writeFileSync(resolve(args[3]), JSON.stringify(report, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  console.log(
    `Replay complete: ${report.calls ?? report.matched} calls; ${report.openedSources ?? report.sources} sources; aggregate report written locally.`,
  );
} catch {
  // Do not echo parser/input errors: they can contain transcript bodies/secrets.
  console.error(
    "Replay refused or failed. Check manifest/limits, explicit source access, pinned checkout dependencies, and a fresh output path. No recorded command was executed.",
  );
  process.exitCode = 1;
} finally {
  if (correlationFd !== undefined) closeSync(correlationFd);
}
