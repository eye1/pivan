#!/usr/bin/env node
// Demo scene runner (T1897): render committed or local scene files to PNG stills.
//
//   npm run demo:scene -- [--out <dir>] [--task-path <dir> | --scratch <dir>] [--timeout <s>] <scene.json>...
//   npm run demo:scene -- --check <scene.json>...
//
// Each scene is validated first (schema, allowlisted steps, overlays, mock composition) and
// refuses before any launch with `<file>: <JSON path>: <reason>`. A valid scene is then run
// on its own fresh `demo:open` instance, which this command starts, uses and stops (also on
// failure or interrupt); it never attaches to or stops an instance it did not start. Stills
// are staged in the run's scratch, verified, then published without overwriting anything.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { DemoSceneError, parseDemoScene, sceneNameFromFile, sceneOutputFiles } = await import(
  join(repo, "src/demo/sceneFormat.ts")
);
const { DEMO_OVERLAY_MAX_BYTES } = await import(join(repo, "src/demo/mockFormat.ts"));
const { buildManifest, expectedFullPageSize, pngSize, runScene, SceneRunError } = await import(
  join(repo, "src/demo/sceneRunner.ts")
);

const BASE_MOCK = join(repo, "demo/mocks/base.ts");
const EMPTY_BASE_OVERLAY = { schema: "pivan.demo-overlay.v1", base: null };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

class UsageError extends Error {}

function usage() {
  return [
    "Usage: npm run demo:scene -- [options] <scene.json>...",
    "  --check            validate the scenes and their mocks only; launch nothing",
    "  --out <dir>        write stills here (default: task scratch evidence/screenshots)",
    "  --task-path <dir>  managed task whose scratch hosts the run (default: $PIVAN_TASK_PATH)",
    "  --scratch <dir>    standalone scratch folder instead of a task; requires --out",
    "  --timeout <s>      readiness timeout per launch (default 180)",
    "Existing output files are never overwritten.",
  ].join("\n");
}

function parseArguments(argv) {
  const options = {
    check: false,
    out: null,
    taskPath: null,
    scratch: null,
    timeout: 180,
    scenes: [],
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const takeValue = () => {
      const value = argv[(index += 1)];
      if (!value || value.startsWith("--")) throw new UsageError(`${arg} requires a value`);
      return value;
    };
    if (arg === "--check") options.check = true;
    else if (arg === "--out") options.out = resolve(takeValue());
    else if (arg === "--task-path") options.taskPath = resolve(takeValue());
    else if (arg === "--scratch") options.scratch = resolve(takeValue());
    else if (arg === "--timeout") options.timeout = Number(takeValue());
    else if (arg === "-h" || arg === "--help") throw new UsageError("");
    else if (arg.startsWith("--")) throw new UsageError(`unknown option ${arg}`);
    else options.scenes.push(resolve(arg));
  }
  if (options.scenes.length === 0) throw new UsageError("at least one scene file is required");
  if (!Number.isFinite(options.timeout) || options.timeout <= 0 || options.timeout > 1800)
    throw new UsageError("--timeout must be a number of seconds up to 1800");
  if (options.check) return options;
  if (options.scratch && options.taskPath)
    throw new UsageError("use --task-path or --scratch, not both");
  if (!options.scratch) options.taskPath ??= process.env.PIVAN_TASK_PATH ?? null;
  if (options.scratch && !options.out) throw new UsageError("--scratch requires --out");
  if (!options.scratch && !options.taskPath)
    throw new UsageError("pass --task-path (or set PIVAN_TASK_PATH), or --scratch with --out");
  return options;
}

/** Read a regular, non-symlink file within the size cap; errors name the scene field. */
function readLimitedFile(file, sceneFile, path) {
  const fail = (message) => {
    throw new DemoSceneError(sceneFile, path, `${file}: ${message}`);
  };
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    fail(`cannot read: ${error.code ?? error.message}`);
  }
  if (stat.isSymbolicLink()) fail("symlinks are not accepted");
  if (!stat.isFile()) fail("not a regular file");
  if (stat.size > DEMO_OVERLAY_MAX_BYTES)
    fail(`${stat.size} bytes exceeds the ${DEMO_OVERLAY_MAX_BYTES}-byte limit`);
  return readFileSync(file);
}

/** Parse and validate one scene file, including its overlay files, before anything launches. */
function loadScene(file) {
  const name = sceneNameFromFile(file);
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    throw new DemoSceneError(file, "(file)", `cannot read: ${error.code ?? error.message}`);
  }
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new DemoSceneError(file, "$", `invalid JSON: ${error.message}`);
  }
  const scene = parseDemoScene(value, file);
  // Overlays in application order: the empty-base marker first, then the scene's own.
  const overlays = [];
  if (scene.mock.base === null)
    overlays.push({ label: "empty-base", bytes: Buffer.from(JSON.stringify(EMPTY_BASE_OVERLAY)) });
  scene.mock.overlays.forEach((overlay, index) => {
    const path = `$.mock.overlays[${index}]`;
    if (typeof overlay === "string") {
      const overlayFile = resolve(dirname(file), overlay);
      overlays.push({
        label: basename(overlayFile),
        bytes: readLimitedFile(overlayFile, file, path),
      });
    } else {
      overlays.push({ label: `inline-${index + 1}`, bytes: Buffer.from(JSON.stringify(overlay)) });
    }
  });
  return { name, file, scene, sceneSha256: sha256(bytes), overlays };
}

/** Write the scene's overlays as files and compose them with the base mock (launcher-grade check). */
function composeCheck(loaded, folder) {
  const files = loaded.overlays.map((overlay, index) => {
    const path = join(folder, `overlay-${index + 1}.json`);
    writeFileSync(path, overlay.bytes, { mode: 0o600 });
    return path;
  });
  const out = join(folder, "composed.json");
  const args = [join(repo, "scripts/demo_mock_compose.mjs"), "--base", BASE_MOCK];
  for (const file of files) args.push("--overlay", file);
  args.push("--out", out);
  const result = spawnSync("node", args, { cwd: repo, encoding: "utf8" });
  if (result.status !== 0) {
    let detail = (result.stderr || result.stdout).trim().replace(/^ERROR: /, "");
    // Overlays were staged under neutral names; report the operator's own overlay instead.
    files.forEach((file, index) => {
      detail = detail.split(file).join(loaded.overlays[index].label);
    });
    throw new DemoSceneError(loaded.file, "$.mock", `mock composition refused: ${detail}`);
  }
  return files;
}

function git(...args) {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

function bridgeClient(port) {
  return async (command) => {
    const wait = Number(command.responseTimeoutMs ?? command.timeoutMs ?? 10_000);
    const response = await fetch(`http://127.0.0.1:${port}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(wait + 15_000),
    });
    const body = await response.json().catch(() => ({}));
    return { status: response.status, result: body.result ?? { error: body.error } };
  };
}

/** The one instance this process started; the only one it may stop. */
const owned = { runDir: null, child: null };

function stopOwned() {
  const runDir = owned.runDir;
  if (!runDir || !existsSync(join(runDir, "receipt.json"))) return;
  owned.runDir = null;
  spawnSync("bash", [join(repo, "scripts/launch_dev_smoke.sh"), "stop", "--run-dir", runDir], {
    cwd: repo,
    encoding: "utf8",
    env: cleanEnvironment(),
    timeout: 60_000,
  });
  // `stop` exits 1 for a run that had already failed; only a run left alive is a problem.
  const status = JSON.parse(readFileSync(join(runDir, "receipt.json"), "utf8")).status;
  if (status !== "stopped" && status !== "failed")
    console.error(
      `warning: demo instance ${runDir} is still ${status}; stop it with launch_dev_smoke.sh stop`,
    );
}

function cleanEnvironment() {
  const env = { ...process.env };
  delete env.BASH_ENV;
  delete env.ENV;
  return env;
}

function launchDemo(args, logFile) {
  return new Promise((resolveLaunch) => {
    const child = spawn("bash", [join(repo, "scripts/launch_dev_smoke.sh"), "demo-open", ...args], {
      cwd: repo,
      env: cleanEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    owned.child = child;
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    child.on("close", (code) => {
      owned.child = null;
      const text = Buffer.concat(chunks).toString("utf8");
      writeFileSync(logFile, text);
      resolveLaunch({ code, text });
    });
  });
}

async function renderScene(loaded, options, context) {
  const { name, scene } = loaded;
  const instance = `scene${randomBytes(4).toString("hex")}`;
  const stagingParent = options.scratch ? options.scratch : join(context.scratchRoot, "disposable");
  const runDir = join(stagingParent, instance);
  const stagingDir = join(stagingParent, `${instance}shots`);
  mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
  const overlayFiles = composeCheck(loaded, stagingDir);
  const args = ["--instance", instance, "--timeout", String(options.timeout)];
  if (options.scratch) args.push("--scratch", options.scratch);
  else args.push("--scratch", context.scratchRoot, "--task-path", options.taskPath);
  for (const file of overlayFiles) args.push("--overlay", file);

  owned.runDir = runDir;
  console.log(`[${name}] launching demo instance ${instance}`);
  const launch = await launchDemo(args, join(stagingDir, "launch.log"));
  if (launch.code !== 0) {
    const tail = launch.text.trim().split("\n").slice(-12).join("\n");
    throw new SceneRunError(
      null,
      `demo:open failed (status ${launch.code}); log ${join(stagingDir, "launch.log")}\n${tail}`,
    );
  }
  const receipt = JSON.parse(readFileSync(join(runDir, "receipt.json"), "utf8"));
  if (receipt.instance !== instance || receipt.runDir !== runDir || !receipt.demo)
    throw new SceneRunError(null, "the launched run is not this scene's own demo instance");
  const call = bridgeClient(receipt.ports[2]);
  const captures = await runScene(scene, call, {
    stage: (capture) => join(stagingDir, `${name}-${capture}.png`),
    sleep: (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)),
    onStep: (index, step) => console.log(`[${name}] step ${index}: ${Object.keys(step)[0]}`),
  });
  return { captures, receipt };
}

function verifyAndDescribe(loaded, captures) {
  const wanted = expectedFullPageSize(loaded.scene.window);
  return captures.map((capture) => {
    const bytes = readFileSync(capture.path);
    const size = pngSize(bytes);
    if (!size) throw new SceneRunError(null, `capture ${capture.name} is not a PNG`);
    if (capture.fullPage && (size.width !== wanted.width || size.height !== wanted.height))
      throw new SceneRunError(
        null,
        `capture ${capture.name} measures ${size.width}x${size.height}, expected ${wanted.width}x${wanted.height}`,
      );
    return {
      name: capture.name,
      file: `${loaded.name}-${capture.name}.png`,
      sha256: sha256(bytes),
      bytes: bytes.length,
      width: size.width,
      height: size.height,
      fullPage: capture.fullPage,
      captureMethod: capture.captureMethod,
      path: capture.path,
    };
  });
}

/** Publish verified stills and the manifest; an existing file is never replaced. */
function publish(outDir, loaded, described, receipt) {
  mkdirSync(outDir, { recursive: true });
  const manifest = buildManifest({
    scene: { name: loaded.name, sha256: loaded.sceneSha256 },
    mock: {
      base: { name: "demo/mocks/base.ts", sha256: receipt.demo.base.sha256 },
      overlays: loaded.overlays.map((overlay) => ({
        name: overlay.label,
        sha256: sha256(overlay.bytes),
      })),
    },
    sourceRevision: git("rev-parse", "HEAD"),
    sourceDirty: git("status", "--porcelain") !== "",
    window: loaded.scene.window,
    captures: described.map(({ path: _path, ...item }) => item),
  });
  for (const item of described)
    copyFileSync(item.path, join(outDir, item.file), constants.COPYFILE_EXCL);
  writeFileSync(
    join(outDir, `${loaded.name}-manifest.json`),
    JSON.stringify(manifest, null, 2) + "\n",
    {
      flag: "wx",
    },
  );
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const loadedScenes = options.scenes.map(loadScene);
  const names = loadedScenes.map((loaded) => loaded.name);
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  if (duplicate) throw new UsageError(`scene name "${duplicate}" is given twice`);

  if (options.check) {
    const folder = mkdtempSync(join(tmpdir(), "pivan-demo-scene-check-"));
    try {
      for (const loaded of loadedScenes) composeCheck(loaded, folder);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    console.log(`demo scenes valid: ${loadedScenes.length}`);
    return;
  }

  const scratchRoot = options.scratch
    ? options.scratch
    : spawnSync("pivan-harness", ["task-scratch", "path", options.taskPath, "--create"], {
        encoding: "utf8",
      }).stdout.trim();
  if (!scratchRoot) throw new UsageError("could not resolve the task scratch folder");
  const outDir = options.out ?? join(scratchRoot, "evidence", "screenshots");
  // Refuse before launching anything when a target already exists.
  for (const loaded of loadedScenes)
    for (const file of sceneOutputFiles(loaded.name, loaded.scene))
      if (existsSync(join(outDir, file)))
        throw new SceneRunError(null, `refusing to overwrite ${join(outDir, file)}`);

  for (const loaded of loadedScenes) {
    try {
      const { captures, receipt } = await renderScene(loaded, options, { scratchRoot });
      const described = verifyAndDescribe(loaded, captures);
      publish(outDir, loaded, described, receipt);
      for (const item of described)
        console.log(`[${loaded.name}] ${join(outDir, item.file)}  ${item.width}x${item.height}`);
    } finally {
      stopOwned();
    }
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    owned.child?.kill(signal);
    stopOwned();
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

try {
  await main();
} catch (error) {
  stopOwned();
  if (error instanceof UsageError) {
    console.error(error.message ? `ERROR: ${error.message}\n\n${usage()}` : usage());
    process.exit(error.message ? 2 : 0);
  }
  if (error instanceof DemoSceneError || error instanceof SceneRunError) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
  throw error;
}
