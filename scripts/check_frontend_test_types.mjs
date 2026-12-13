import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import {
  isTestFile,
  manifestPath,
  nodeTypes,
  nonRenderingTypes,
  testRoot,
  testType,
  testTypes,
} from "../frontend-tooling/frontend-test-types.mjs";

export function scanFrontendTests(root) {
  const tests = new Map();
  const helpers = [];
  let productionBytes = 0;
  const source = join(root, "src");
  for (const entry of readdirSync(source, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const file = relative(root, path).split(sep).join("/");
    if (entry.isSymbolicLink() && isTestFile(file)) {
      throw new Error(`${file}: test files must not be symbolic links`);
    }
    if (!entry.isFile()) continue;
    if (isTestFile(file)) {
      const content = readFileSync(path);
      const text = content.toString();
      const render = ts
        .preProcessFile(text, true, true)
        .importedFiles.some(
          ({ fileName }) => fileName === "@testing-library/react" || fileName === "./test-utils",
        );
      const environment = /@(?:vitest|jest)-environment\s+(\S+)/.exec(text)?.[1];
      tests.set(file, { bytes: content.length, render, typed: testType(file), environment });
    } else if (file.startsWith(testRoot)) {
      helpers.push(readFileSync(path).length);
    } else if (/(?<!\.d)\.tsx?$/.test(file)) {
      productionBytes += readFileSync(path).length;
    }
  }
  return { tests, helpers, productionBytes };
}

export function frontendTestReport({ tests, helpers, productionBytes }, manifest) {
  const groups = Object.fromEntries(
    [...testTypes, "untyped render", "untyped non-render"].map((label) => [
      label,
      { count: 0, bytes: 0 },
    ]),
  );
  let total = 0;
  for (const { bytes, render, typed } of tests.values()) {
    const group = groups[typed?.type ?? (render ? "untyped render" : "untyped non-render")];
    group.count++;
    group.bytes += bytes;
    total += bytes;
  }
  const journeys = new Map();
  for (const [file, { typed }] of tests) {
    if (typed?.type !== "journey") continue;
    const feature = manifest.journeys[file] ?? "unregistered";
    journeys.set(feature, (journeys.get(feature) ?? 0) + 1);
  }
  const ratio = productionBytes ? total / productionBytes : Infinity;
  const renderBytes = groups["untyped render"].bytes;
  return [
    ...Object.entries(groups).map(
      ([label, { count, bytes }]) => `${label}: ${count} files, ${bytes} B`,
    ),
    `Tests: ${tests.size} files, ${total} B`,
    `Helpers (excluded): ${helpers.length} files, ${helpers.reduce((sum, bytes) => sum + bytes, 0)} B`,
    `Production: ${productionBytes} B; test/prod ratio: ${ratio.toFixed(2)}`,
    `Journeys by feature: ${
      [...journeys]
        .sort()
        .map(([feature, count]) => `${feature}: ${count}`)
        .join(", ") || "none"
    }`,
    ...manifest.milestones.map(({ name, date, slices, untypedRenderBytes, testProdRatio }) => {
      const renderMet = renderBytes <= untypedRenderBytes;
      const ratioMet = ratio <= testProdRatio;
      return `${name} (${slices}, by ${date}): ${renderMet && ratioMet ? "met" : "not met"} (render ≤ ${untypedRenderBytes} B: ${renderMet ? "met" : "not met"}; ratio ≤ ${testProdRatio}: ${ratioMet ? "met" : "not met"})`;
    }),
  ].join("\n");
}

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const byteLimit = (entry) => (record(entry) ? entry.bytes : entry);
const hasReason = (entry) =>
  record(entry) && typeof entry.reason === "string" && !!entry.reason.trim();

function parseManifest(text, label) {
  const manifest = JSON.parse(text);
  if (
    !record(manifest) ||
    !record(manifest.legacy) ||
    !record(manifest.renderBytes) ||
    !record(manifest.journeys) ||
    !Array.isArray(manifest.milestones)
  ) {
    throw new Error(`${label}: expected legacy, renderBytes, journeys and milestones`);
  }
  return manifest;
}

function readBaseManifest(root, baseRef) {
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  let revision;
  if (baseRef === undefined) {
    try {
      revision = git("merge-base", "origin/main", "HEAD");
    } catch {
      throw new Error(
        "Cannot resolve frontend test merge-base with origin/main; fetch origin main and unshallow the checkout if needed. If the histories are unrelated, set FRONTEND_TEST_TYPES_BASE to the intended baseline commit.",
      );
    }
  } else {
    try {
      revision = git("rev-parse", "--verify", "--end-of-options", `${baseRef}^{commit}`);
    } catch {
      throw new Error(
        `Cannot resolve frontend test baseline ${baseRef}; fetch the base before checking.`,
      );
    }
  }
  if (!git("ls-tree", revision, "--", manifestPath)) return null;
  return parseManifest(git("show", `${revision}:${manifestPath}`), `${revision}:${manifestPath}`);
}

function checkLegacy(tests, current, previous, problems) {
  for (const [file, project] of Object.entries(current.legacy)) {
    const test = tests.get(file);
    if (!test || test.typed || !file.startsWith(testRoot)) {
      problems.push(`${file}: stale legacy entry; remove it from legacy`);
    }
    if (project !== "node" && project !== "dom") {
      problems.push(`${file}: legacy project must be node or dom`);
    }
    if (previous && !Object.hasOwn(previous.legacy, file)) {
      const entry = project === "node" ? "legacy Node list growth" : "new legacy entry";
      problems.push(`${file}: ${entry}; give the new test a type instead`);
    } else if (previous && previous.legacy[file] !== project) {
      problems.push(`${file}: legacy project cannot change; migrate to a typed filename instead`);
    }
  }
  for (const [file, entry] of Object.entries(current.renderBytes)) {
    const limit = byteLimit(entry);
    const test = tests.get(file);
    if (!Number.isSafeInteger(limit) || limit < 0 || (record(entry) && !hasReason(entry))) {
      problems.push(`${file}: invalid render byte record`);
      continue;
    }
    if (!test?.render || test.typed || !Object.hasOwn(current.legacy, file)) {
      problems.push(`${file}: stale render byte record; remove it from renderBytes`);
    } else if (test.bytes !== limit) {
      if (test.bytes > limit) {
        problems.push(
          `${file}: render test grew from ${limit} B to ${test.bytes} B; shrink it, type it, or record a reason for growth`,
        );
      } else {
        problems.push(
          `${file}: stale render byte record (${limit} B, actual ${test.bytes} B); lower it to the actual size`,
        );
      }
    }
    const old = previous?.renderBytes[file];
    if (
      previous &&
      limit > (byteLimit(old) ?? 0) &&
      (!hasReason(entry) || (record(old) && old.reason === entry.reason))
    ) {
      problems.push(`${file}: raising the render byte limit requires a new reason in the manifest`);
    }
  }
}

function checkJourneys(tests, journeys, owners, problems) {
  const perFeature = new Map();
  for (const [file, feature] of Object.entries(journeys).sort()) {
    if (tests.get(file)?.typed?.type !== "journey") {
      problems.push(`${file}: stale journey registration; remove it from journeys`);
    } else if (typeof feature !== "string" || !Object.hasOwn(owners, feature)) {
      problems.push(
        `${file}: unknown journey feature ${JSON.stringify(feature)}; use a feature from frontend-ownership.json`,
      );
    } else {
      const count = (perFeature.get(feature) ?? 0) + 1;
      perFeature.set(feature, count);
      if (count > 3)
        problems.push(`${file}: journey cap exceeded; ${feature} may have at most 3 journeys`);
    }
  }
}

export function frontendTestProblems({ tests }, current, previous, owners) {
  const problems = [];
  for (const [file, { render, typed, environment }] of [...tests].sort()) {
    if (!file.startsWith(testRoot)) {
      problems.push(`${file}: frontend tests belong in ${testRoot}`);
    } else if (!typed && !Object.hasOwn(current.legacy, file)) {
      problems.push(`${file}: new untyped test; use one of ${testTypes.join(", ")}`);
    } else if (!typed && render && !Object.hasOwn(current.renderBytes, file)) {
      problems.push(`${file}: missing render byte record`);
    } else if (typed) {
      const { type, extension } = typed;
      if (nonRenderingTypes.includes(type) && extension !== "ts") {
        problems.push(`${file}: ${type} tests must use .ts, not .tsx`);
      }
      if (type === "journey" && !Object.hasOwn(current.journeys, file)) {
        problems.push(
          `${file}: unregistered journey; register it to one feature in ${manifestPath}`,
        );
      }
      const expected = nodeTypes.includes(type) ? "node" : "jsdom";
      if (environment && environment !== expected) {
        problems.push(
          `${file}: ${type} tests run in ${expected}; remove the ${environment} environment override`,
        );
      }
    }
  }
  checkLegacy(tests, current, previous, problems);
  checkJourneys(tests, current.journeys, owners, problems);
  return problems;
}

export function checkFrontendTests(root, baseRef) {
  const current = parseManifest(readFileSync(join(root, manifestPath), "utf8"), manifestPath);
  const previous = readBaseManifest(root, baseRef);
  const { owners } = JSON.parse(
    readFileSync(join(root, "frontend-tooling/frontend-ownership.json"), "utf8"),
  );
  return frontendTestProblems(scanFrontendTests(root), current, previous, owners);
}

function main() {
  const root = resolve(import.meta.dirname, "..");
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--report") {
    const manifest = parseManifest(readFileSync(join(root, manifestPath), "utf8"), manifestPath);
    console.log(frontendTestReport(scanFrontendTests(root), manifest));
    return;
  }
  if (args.length !== 0)
    throw new Error("Usage: node scripts/check_frontend_test_types.mjs [--report]");
  const problems = checkFrontendTests(root, process.env.FRONTEND_TEST_TYPES_BASE);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Frontend test types and render byte records are valid.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
