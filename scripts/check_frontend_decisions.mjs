import { readFileSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { productionFiles } from "../frontend-tooling/frontend-boundaries.mjs";
import {
  allowanceKey,
  decisionManifestPath,
  decisionViolations,
  isRecord,
  productionSizesPath,
  validCount,
  validateDecisionManifest,
} from "../frontend-tooling/frontend-decision-gate.mjs";
import {
  analyzeModule,
  parseSource,
  relativeValueImports,
} from "../frontend-tooling/frontend-decisions.mjs";
import {
  isTestFile,
  manifestPath as testTypesPath,
  testRoot,
} from "../frontend-tooling/frontend-test-types.mjs";

const metrics = [
  ["rulesInside", "rules inside", ""],
  ["workflowInside", "workflow inside", ""],
  ["pairedRenderBytes", "paired render", " B"],
];
const resolution = { moduleResolution: ts.ModuleResolutionKind.Bundler };
const byFile = (a, b) => a.file.localeCompare(b.file, "en");
const relativePath = (root, path) => relative(root, path).replaceAll("\\", "/");
const stem = (file) =>
  basename(file)
    .replace(/\.tsx?$/, "")
    .toLowerCase();
const testStem = (file) => stem(file).replace(/\.test$/, "");

function readJson(root, file) {
  try {
    return JSON.parse(readFileSync(resolve(root, file), "utf8"));
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  }
}

function readProductionSizes(root) {
  const raw = readJson(root, productionSizesPath);
  if (raw?.schemaVersion !== 1 || !Array.isArray(raw.entries)) {
    throw new Error(`${productionSizesPath}: expected schemaVersion 1 and an entries array`);
  }
  const sizes = new Map();
  for (const [index, row] of raw.entries.entries()) {
    if (
      !isRecord(row) ||
      typeof row.path !== "string" ||
      !validCount(row.bytes) ||
      sizes.has(row.path)
    ) {
      throw new Error(
        `${productionSizesPath}: correct the path or bytes in entries row ${index + 1}`,
      );
    }
    sizes.set(row.path, row.bytes);
  }
  return sizes;
}

function readRenderBytes(root) {
  const renderBytes = readJson(root, testTypesPath)?.renderBytes;
  if (!isRecord(renderBytes)) throw new Error(`${testTypesPath}: expected renderBytes`);
  return Object.entries(renderBytes).map(([file, value]) => {
    const bytes = isRecord(value) ? value.bytes : value;
    if (
      !file.startsWith(testRoot) ||
      !isTestFile(file) ||
      relativePath(root, resolve(root, file)) !== file ||
      !validCount(bytes)
    ) {
      throw new Error(`${testTypesPath}: invalid renderBytes entry for ${file}`);
    }
    return { file, bytes };
  });
}

function prepareDecisionScan(root) {
  const raw = readJson(root, decisionManifestPath);
  const files = new Set(
    productionFiles(resolve(root, "src"))
      .filter((file) => /(?<!\.d)\.tsx?$/.test(file) && !isTestFile(file))
      .map((file) => relativePath(root, file)),
  );
  return { files, manifest: validateDecisionManifest(raw, files) };
}

function scanModules(root, files, thresholds) {
  return new Map(
    [...files].map((file) => {
      const data = readFileSync(resolve(root, file));
      return [
        file,
        { ...analyzeModule(file, data.toString("utf8"), thresholds), fileBytes: data.length },
      ];
    }),
  );
}

export function checkFrontendDecisions(root) {
  const { files, manifest } = prepareDecisionScan(root);
  if (manifest.problems.length > 0) return manifest.problems;
  const sharedSizes = readProductionSizes(root);
  return decisionViolations(scanModules(root, files, manifest.thresholds), manifest, sharedSizes);
}

function scanRenderTests(root, modules) {
  const resolveImports = (file, imports) =>
    imports.flatMap(({ specifier }) => {
      const result = ts.resolveModuleName(
        specifier,
        resolve(root, file),
        resolution,
        ts.sys,
      ).resolvedModule;
      const module = result && modules.get(relativePath(root, result.resolvedFileName));
      return module ? [module] : [];
    });
  const flagged = (module) => module.rulesInside || module.workflowInside;
  return readRenderBytes(root)
    .map(({ file, bytes }) => {
      const source = parseSource(file, readFileSync(resolve(root, file), "utf8"));
      const imported = resolveImports(file, relativeValueImports(source)).sort(byFile);
      const name = testStem(file);
      const ui = imported.filter((module) => module.role === "ui");
      const owner =
        imported.find(
          (module) => name === stem(module.file) || name.startsWith(`${stem(module.file)}.`),
        ) ?? ui.toSorted((a, b) => b.decisionBytes - a.decisionBytes || byFile(a, b))[0];
      const paired = new Set(imported.filter(flagged));
      for (const component of ui) {
        if (!name.includes(stem(component.file))) continue;
        for (const hook of resolveImports(component.file, component.imports)) {
          if (hook.role === "hook" && flagged(hook)) paired.add(hook);
        }
      }
      return { file, bytes, owner, paired: [...paired].sort(byFile) };
    })
    .sort((a, b) => b.bytes - a.bytes || byFile(a, b));
}

function milestoneLine({ name, date, slices, ...targets }, totals) {
  const met = (key) => totals[key] <= targets[key];
  const status = (passed) => (passed ? "met" : "not met");
  const conditions = metrics.map(
    ([key, label, unit]) => `${label} ≤ ${targets[key]}${unit}: ${status(met(key))}`,
  );
  return `${name} (${slices}, by ${date}): ${status(metrics.every(([key]) => met(key)))} (${conditions.join("; ")})`;
}

export function frontendDecisionReport(root) {
  const { files, manifest } = prepareDecisionScan(root);
  if (manifest.problems.length > 0) throw new Error(manifest.problems.join("\n"));
  const { thresholds, milestones, allowances } = manifest;
  const modules = scanModules(root, files, thresholds);
  const sortedModules = [...modules.values()].sort(byFile);
  const rules = sortedModules.filter((module) => module.rulesInside);
  const workflows = sortedModules.filter((module) => module.workflowInside);
  const tests = scanRenderTests(root, modules);
  const pairedTests = tests.filter(({ paired }) => paired.length > 0);
  const sumBytes = (entries) => entries.reduce((sum, { bytes }) => sum + bytes, 0);
  const totals = {
    rulesInside: rules.length,
    workflowInside: workflows.length,
    pairedRenderBytes: sumBytes(pairedTests),
  };
  const moduleLine = (key, flag) => (module) =>
    `  ${module.file}: ${module.fileBytes} B file, ${module[key]} B flagged${allowances.has(allowanceKey(flag, module.file)) ? " (allowlisted)" : ""}`;
  const testLine = ({ file, bytes, owner }) =>
    `  ${file}: ${bytes} B; owner: ${owner ? `${owner.file} (${owner.decisionBytes} B decisions)` : "none identified"}`;
  return [
    `Rules inside: ${rules.length} modules`,
    ...rules.map(moduleLine("pureRuleBytes", "rulesInside")),
    `Workflow inside: ${workflows.length} modules`,
    ...workflows.map(moduleLine("workflowBytes", "workflowInside")),
    `Paired untyped render: ${pairedTests.length} tests, ${totals.pairedRenderBytes} B`,
    ...pairedTests.map(
      (test) => `${testLine(test)}; pairs: ${test.paired.map(({ file }) => file).join(", ")}`,
    ),
    `Total untyped render: ${tests.length} tests, ${sumBytes(tests)} B`,
    `Heaviest untyped render tests (top ${Math.min(20, tests.length)}):`,
    ...tests.slice(0, 20).map(testLine),
    ...milestones.map((milestone) => milestoneLine(milestone, totals)),
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const root = resolve(import.meta.dirname, "..");
    if (process.argv.includes("--report")) {
      console.log(frontendDecisionReport(root));
    } else {
      const problems = checkFrontendDecisions(root);
      if (problems.length > 0) {
        console.error(problems.join("\n"));
        process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
