import { readFileSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { productionFiles } from "../frontend-tooling/frontend-boundaries.mjs";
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

const manifestPath = "frontend-tooling/frontend-decisions.json";
const thresholdKeys = [
  "minDecisionUnitBytes",
  "rulesInsideBytes",
  "uiWorkflowBytes",
  "hookWorkflowBytes",
];
const metrics = [
  ["rulesInside", "rules inside", ""],
  ["workflowInside", "workflow inside", ""],
  ["pairedRenderBytes", "paired render", " B"],
];
const resolution = { moduleResolution: ts.ModuleResolutionKind.Bundler };
const byFile = (a, b) => a.file.localeCompare(b.file, "en");
const validCount = (value) => Number.isSafeInteger(value) && value >= 0;
const nonempty = (value) => typeof value === "string" && Boolean(value.trim());
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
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

function readDecisionManifest(root) {
  const manifest = readJson(root, manifestPath);
  if (manifest?.schemaVersion !== 1) throw new Error(`${manifestPath}: expected schemaVersion 1`);
  for (const key of thresholdKeys) {
    const value = manifest.thresholds?.[key];
    if (!validCount(value) || value === 0) {
      throw new Error(`${manifestPath}: thresholds.${key} must be a positive integer`);
    }
  }
  if (!Array.isArray(manifest.milestones) || manifest.milestones.length === 0) {
    throw new Error(`${manifestPath}: expected a non-empty milestones array`);
  }
  const names = new Set();
  for (const [index, milestone] of manifest.milestones.entries()) {
    const date = milestone?.date;
    if (
      !nonempty(milestone?.name) ||
      names.has(milestone.name) ||
      !nonempty(milestone.slices) ||
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      !metrics.every(([key]) => validCount(milestone[key]))
    ) {
      throw new Error(`${manifestPath}: invalid milestone at index ${index}`);
    }
    names.add(milestone.name);
  }
  return manifest;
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

function scanModules(root, thresholds) {
  return new Map(
    productionFiles(resolve(root, "src"))
      .filter((file) => /(?<!\.d)\.tsx?$/.test(file))
      .map((path) => {
        const file = relativePath(root, path);
        return [file, analyzeModule(file, readFileSync(path, "utf8"), thresholds)];
      }),
  );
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
  const { thresholds, milestones } = readDecisionManifest(root);
  const modules = scanModules(root, thresholds);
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
  const moduleLine = (key) => (module) =>
    `  ${module.file}: ${module.fileBytes} B file, ${module[key]} B flagged`;
  const testLine = ({ file, bytes, owner }) =>
    `  ${file}: ${bytes} B; owner: ${owner ? `${owner.file} (${owner.decisionBytes} B decisions)` : "none identified"}`;
  return [
    `Rules inside: ${rules.length} modules`,
    ...rules.map(moduleLine("pureRuleBytes")),
    `Workflow inside: ${workflows.length} modules`,
    ...workflows.map(moduleLine("workflowBytes")),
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
    console.log(frontendDecisionReport(resolve(import.meta.dirname, "..")));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
