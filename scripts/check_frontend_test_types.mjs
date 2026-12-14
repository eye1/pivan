import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import {
  helperExclusions,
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
  const helpers = new Map();
  const excludedHelpers = new Map();
  let productionBytes = 0;
  const source = join(root, "src");
  for (const entry of readdirSync(source, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const file = relative(root, path).split(sep).join("/");
    const testFile = isTestFile(file);
    const inTestRoot = file.startsWith(testRoot);
    const excluded = helperExclusions.includes(file);
    if (entry.isSymbolicLink()) {
      if (testFile) throw new Error(`${file}: test files must not be symbolic links`);
      if (inTestRoot && !excluded) {
        throw new Error(`${file}: helpers must not be symbolic links`);
      }
    }
    if (!entry.isFile()) continue;
    if (testFile) {
      const content = readFileSync(path);
      const text = content.toString();
      const render = ts
        .preProcessFile(text, true, true)
        .importedFiles.some(
          ({ fileName }) => fileName === "@testing-library/react" || fileName === "./test-utils",
        );
      const environment = /@(?:vitest|jest)-environment\s+(\S+)/.exec(text)?.[1];
      tests.set(file, { bytes: content.length, render, typed: testType(file), environment });
    } else if (inTestRoot) {
      const inventory = excluded ? excludedHelpers : helpers;
      inventory.set(file, readFileSync(path).length);
    } else if (/(?<!\.d)\.tsx?$/.test(file)) {
      productionBytes += readFileSync(path).length;
    }
  }
  return { tests, helpers, excludedHelpers, productionBytes };
}

export function frontendTestReport({ tests, helpers, excludedHelpers, productionBytes }, manifest) {
  const groups = Object.fromEntries(
    [...testTypes, "untyped render", "untyped non-render"].map((label) => [
      label,
      { count: 0, bytes: 0 },
    ]),
  );
  let testBytes = 0;
  for (const { bytes, render, typed } of tests.values()) {
    const group = groups[typed?.type ?? (render ? "untyped render" : "untyped non-render")];
    group.count++;
    group.bytes += bytes;
    testBytes += bytes;
  }
  const journeys = new Map();
  for (const [file, { typed }] of tests) {
    if (typed?.type !== "journey") continue;
    const feature = manifest.journeys[file] ?? "unregistered";
    journeys.set(feature, (journeys.get(feature) ?? 0) + 1);
  }
  const helperBytes = [...helpers.values()].reduce((sum, bytes) => sum + bytes, 0);
  const total = testBytes + helperBytes;
  const ratio = productionBytes ? total / productionBytes : Infinity;
  const renderBytes = groups["untyped render"].bytes;
  return [
    ...Object.entries(groups).map(
      ([label, { count, bytes }]) => `${label}: ${count} files, ${bytes} B`,
    ),
    `Test files: ${tests.size} files, ${testBytes} B`,
    `Helpers: ${helpers.size} files, ${helperBytes} B`,
    `Tests incl. helpers: ${tests.size + helpers.size} files, ${total} B`,
    ...[...excludedHelpers].sort().map(([file, bytes]) => `Excluded: ${file}, ${bytes} B`),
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

function parseManifest(text, label, { baseline = false } = {}) {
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
  for (const key of ["nonRenderBytes", "helperBytes"]) {
    if (baseline && !Object.hasOwn(manifest, key)) continue;
    if (!record(manifest[key])) throw new Error(`${label}: expected ${key} to be an object`);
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
  return parseManifest(git("show", `${revision}:${manifestPath}`), `${revision}:${manifestPath}`, {
    baseline: true,
  });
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
}

function checkByteRecords(sizes, entries, key, label, baselineEntry, problems) {
  const helper = key === "helperBytes";
  for (const file of sizes.keys()) {
    if (!Object.hasOwn(entries, file)) {
      const fix = helper ? "; add { bytes, reason }" : "";
      problems.push(`${file}: missing ${label} byte record in ${key}${fix}`);
    }
  }
  for (const [file, entry] of Object.entries(entries)) {
    const limit = byteLimit(entry);
    const actual = sizes.get(file);
    if (!Number.isSafeInteger(limit) || limit < 0 || (record(entry) && !hasReason(entry))) {
      problems.push(`${file}: invalid ${label} byte record in ${key}`);
      continue;
    }
    if (actual === undefined) {
      problems.push(`${file}: stale ${label} byte record; remove it from ${key}`);
      continue;
    }
    if (actual > limit) {
      const subject = helper ? label : `${label} test`;
      const fix = helper ? "shrink it" : "shrink it, type it";
      problems.push(
        `${file}: ${subject} grew from ${limit} B to ${actual} B; ${fix}, or record a reason in ${key}`,
      );
    } else if (actual < limit) {
      problems.push(
        `${file}: stale ${label} byte record in ${key} (${limit} B, actual ${actual} B); lower it to the actual size`,
      );
    }
    if (!baselineEntry) continue;
    const old = baselineEntry(file);
    if (helper && old === undefined) {
      if (!hasReason(entry)) problems.push(`${file}: new helper requires a reason in ${key}`);
    } else if (
      limit > (byteLimit(old) ?? 0) &&
      (!hasReason(entry) || (record(old) && old.reason === entry.reason))
    ) {
      problems.push(`${file}: raising the ${label} byte limit requires a new reason in ${key}`);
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

export function frontendTestProblems({ tests, helpers }, current, previous, owners) {
  const problems = [];
  const renderSizes = new Map();
  const nonRenderSizes = new Map();
  for (const [file, { bytes, render, typed, environment }] of [...tests].sort()) {
    if (!file.startsWith(testRoot)) {
      problems.push(`${file}: frontend tests belong in ${testRoot}`);
    } else if (!typed && !Object.hasOwn(current.legacy, file)) {
      problems.push(`${file}: new untyped test; use one of ${testTypes.join(", ")}`);
    } else if (!typed) {
      (render ? renderSizes : nonRenderSizes).set(file, bytes);
    } else {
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
  const legacyBaseline = (file) => previous.renderBytes[file] ?? previous.nonRenderBytes?.[file];
  checkByteRecords(
    renderSizes,
    current.renderBytes,
    "renderBytes",
    "render",
    previous ? legacyBaseline : undefined,
    problems,
  );
  checkByteRecords(
    nonRenderSizes,
    current.nonRenderBytes,
    "nonRenderBytes",
    "non-render",
    previous?.nonRenderBytes ? legacyBaseline : undefined,
    problems,
  );
  checkByteRecords(
    helpers,
    current.helperBytes,
    "helperBytes",
    "helper",
    previous?.helperBytes ? (file) => previous.helperBytes[file] : undefined,
    problems,
  );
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
    console.log("Frontend test types and byte records are valid.");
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
