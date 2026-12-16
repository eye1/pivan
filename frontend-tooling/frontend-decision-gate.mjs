import { posix } from "node:path";
import { isTestFile } from "./frontend-test-types.mjs";

export const decisionManifestPath = "frontend-tooling/frontend-decisions.json";
export const productionSizesPath = "scripts/production-file-sizes.json";
const flags = ["rulesInside", "workflowInside"];
const thresholdKeys = [
  "minDecisionUnitBytes",
  "rulesInsideBytes",
  "uiWorkflowBytes",
  "hookWorkflowBytes",
];
const genericReasons = new Set([
  "baseline",
  "existing",
  "existing code",
  "existing file",
  "existing owner",
  "false positive",
  "grandfathered",
  "ignore",
  "known issue",
  "legacy",
  "legacy code",
  "n/a",
  "na",
  "needed",
  "none",
  "ok",
  "required",
  "temporary",
  "wip",
]);
export const validCount = (value) => Number.isSafeInteger(value) && value >= 0;
export const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value) => typeof value === "string" && Boolean(value.trim());
export const allowanceKey = (flag, path) => `${flag}:${path}`;

function reasonProblem(reason) {
  if (!nonempty(reason)) return "missing reason";
  const normalized = reason.trim().replace(/\s+/gu, " ");
  if (
    genericReasons.has(normalized.toLowerCase().replace(/\.+$/, "")) ||
    /\b(?:todo|tbd|fixme|xxx)\b/i.test(normalized)
  ) {
    return "generic or placeholder reason";
  }
  if (normalized.split(" ").length < 4) return "short reason (fewer than four words)";
  return null;
}

function validPath(path) {
  return (
    typeof path === "string" &&
    path.startsWith("src/") &&
    /(?<!\.d)\.tsx?$/.test(path) &&
    !isTestFile(path) &&
    !path.split("/").includes("__tests__") &&
    !/[*?\[\]\\\0\r\n]/.test(path) &&
    posix.normalize(path) === path
  );
}

function validMilestone(row, names) {
  const date = row?.date;
  return (
    nonempty(row?.name) &&
    !names.has(row.name) &&
    nonempty(row.slices) &&
    typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date &&
    [...flags, "pairedRenderBytes"].every((key) => validCount(row[key]))
  );
}

function readRows(rows, name, keys, files, addProblem) {
  const records = new Map();
  if (!Array.isArray(rows)) {
    addProblem(`${name} must be an array`);
    return records;
  }
  const isAllowance = name === "flagAllowlist";
  for (const [index, row] of rows.entries()) {
    const label = `${name} row ${index + 1}${typeof row?.path === "string" ? ` (${JSON.stringify(row.path)})` : ""}`;
    if (!isRecord(row)) {
      addProblem(`${label}: provide an object with exactly ${keys.join(", ")}`);
      continue;
    }
    if (Object.keys(row).length !== keys.length || keys.some((key) => !Object.hasOwn(row, key))) {
      addProblem(`${label}: provide exactly ${keys.join(", ")}`);
    }
    const { path, flag, bytes, reason } = row;
    const productionPath = validPath(path);
    if (!productionPath) {
      addProblem(
        `${label}: use a normalized production .ts or .tsx path under src/ with no wildcards`,
      );
    } else if (!files.has(path)) {
      addProblem(
        `${label}: file is not in the production scan; correct the path or remove the row`,
      );
    }
    const knownFlag = !isAllowance || flags.includes(flag);
    if (!knownFlag) addProblem(`${label}: unknown flag; use ${flags.join(" or ")}`);
    if (!isAllowance && !validCount(bytes))
      addProblem(`${label}: bytes must be a non-negative safe integer`);
    const problem = reasonProblem(reason);
    if (problem) addProblem(`${label}: ${problem}; provide a file-specific reason`);
    if (!productionPath || !knownFlag) continue;
    const key = isAllowance ? allowanceKey(flag, path) : path;
    if (records.has(key)) {
      addProblem(
        `${label}: duplicate ${isAllowance ? `${flag} allowance` : "size row"}; keep one row`,
      );
    } else {
      records.set(key, row);
    }
  }
  return records;
}

export function validateDecisionManifest(raw, files) {
  const problems = [];
  const addProblem = (problem) => problems.push(`${decisionManifestPath}: ${problem}`);
  if (!isRecord(raw)) {
    addProblem("expected a manifest object with schemaVersion 1");
    return { problems };
  }
  if (raw.schemaVersion !== 1) addProblem("expected schemaVersion 1");
  const manifestKeys = ["schemaVersion", "thresholds", "milestones", "flagAllowlist", "sizes"];
  for (const key of Object.keys(raw)) {
    if (!manifestKeys.includes(key)) addProblem(`unknown field ${JSON.stringify(key)}; remove it`);
  }
  const { thresholds, milestones } = raw;
  for (const key of thresholdKeys) {
    if (!validCount(thresholds?.[key]) || thresholds[key] === 0) {
      addProblem(`thresholds.${key} must be a positive integer`);
    }
  }
  if (!Array.isArray(milestones) || milestones.length === 0) {
    addProblem("expected a non-empty milestones array");
  } else {
    const names = new Set();
    for (const [index, milestone] of milestones.entries()) {
      if (!validMilestone(milestone, names)) addProblem(`invalid milestone at index ${index}`);
      else names.add(milestone.name);
    }
  }
  const allowances = readRows(
    raw.flagAllowlist,
    "flagAllowlist",
    ["flag", "path", "reason"],
    files,
    addProblem,
  );
  const sizes = readRows(raw.sizes, "sizes", ["path", "bytes", "reason"], files, addProblem);
  return { problems, thresholds, milestones, allowances, sizes };
}

export function decisionViolations(modules, { allowances, sizes }, sharedSizes) {
  const problems = [];
  for (const [path, module] of modules) {
    for (const flag of flags) {
      if (module[flag] && !allowances.has(allowanceKey(flag, path))) {
        problems.push(
          `${path}: ${flag} has no allowance; move the decision code out or add a reviewed flagAllowlist row in ${decisionManifestPath}`,
        );
      }
    }
  }
  const covered = new Set();
  for (const { flag, path } of allowances.values()) {
    covered.add(path);
    if (!modules.get(path)[flag]) {
      problems.push(
        `${path}: stale ${flag} allowance in ${decisionManifestPath}; remove the row in the PR that cleared the flag`,
      );
    }
  }
  for (const path of covered) {
    if (!sizes.has(path)) {
      problems.push(
        `${path}: missing sizes row in ${decisionManifestPath}; record the exact on-disk bytes with the reviewed allowance`,
      );
    }
  }
  for (const { path, bytes } of sizes.values()) {
    const actual = modules.get(path).fileBytes;
    if (!covered.has(path)) {
      problems.push(
        `${path}: stale sizes row in ${decisionManifestPath} (no allowance); remove it`,
      );
    } else if (actual > bytes) {
      problems.push(
        `${path}: grew from ${bytes} to ${actual} bytes; move the added decision code out or raise the record in ${decisionManifestPath} with a reviewed reason`,
      );
    } else if (actual < bytes) {
      problems.push(
        `${path}: shrank from ${bytes} to ${actual} bytes; lower the record in ${decisionManifestPath}`,
      );
    }
    const shared = sharedSizes.get(path);
    if (shared !== undefined && shared !== bytes) {
      problems.push(
        `${path}: ${decisionManifestPath} records ${bytes} bytes but ${productionSizesPath} records ${shared}; make both records agree with the on-disk size`,
      );
    }
  }
  return problems;
}
