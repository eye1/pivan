#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildTaskStateMap,
  classifyGroups,
  cleanupPlan,
  defaultRepositoryRoot,
  defaultWorktreeRoot,
  formatInventory,
  groupProcesses,
  parseLsofCwd,
  parseLsofListeningPorts,
  parsePsOutput,
  processKind,
  summarizeGroups,
} from "./dev_process_audit_lib.mjs";

function usage() {
  console.log(`Usage:
  node scripts/dev_process_audit.mjs [inventory] [options]
  node scripts/dev_process_audit.mjs cleanup --execute [options]

Default mode is read-only inventory. Cleanup is explicit and conservative: without
--execute it prints the stale-process kill plan only. The helper never uses pkill
and only targets processes classified as stale Pivan dev groups.

Options:
  --harness-root <path>   Harness/control workspace root (default: inferred)
  --repo-root <path>      Primary Pivan source clone
  --worktree-root <path>  Pivan task worktree root (default: app-owned Application Support root; legacy roots are still recognized)
  --current-task <TNNNN>  Current task to preserve (default: T0276)
  --json                 Print JSON inventory
  --execute              In cleanup mode, send TERM to classified stale PIDs
  --help                 Show this help
`);
}

function parseArgs(argv) {
  const args = [...argv];
  const options = { mode: "inventory", currentTaskId: "T0276", json: false, execute: false };
  if (args[0] === "inventory" || args[0] === "cleanup") options.mode = args.shift();
  while (args.length) {
    const arg = args.shift();
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--execute") options.execute = true;
    else if (arg === "--harness-root") options.harnessRoot = args.shift();
    else if (arg === "--repo-root") options.repoRoot = args.shift();
    else if (arg === "--worktree-root") options.worktreeRoot = args.shift();
    else if (arg === "--current-task") options.currentTaskId = args.shift();
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (
    !options.help &&
    (options.currentTaskId?.length !== 5 ||
      !/^T(?!0000)[0-9]{4}$/.test(options.currentTaskId ?? ""))
  ) {
    throw new Error("--current-task requires a canonical ID, T0001–T9999");
  }
  return options;
}

function isHarnessRoot(candidate) {
  const hasInstructionMarker = existsSync(resolve(candidate, "AGENTS.md"));
  const hasAgentTooling =
    existsSync(resolve(candidate, "scripts/agent")) ||
    existsSync(resolve(candidate, ".agents/commands")) ||
    existsSync(resolve(candidate, "scripts/rh-checklist.py"));
  return (
    existsSync(resolve(candidate, "epics")) &&
    existsSync(resolve(candidate, "README.md")) &&
    existsSync(resolve(candidate, "scripts")) &&
    hasInstructionMarker &&
    hasAgentTooling
  );
}

function findHarnessRoot(start) {
  let current = start;
  while (current !== dirname(current)) {
    if (isHarnessRoot(current)) return current;
    current = dirname(current);
  }
  return "";
}

function commandOutput(command, args, timeout = 2500) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout,
    });
  } catch {
    return "";
  }
}

function collectProcesses() {
  const psOutput = commandOutput(
    "ps",
    ["-axo", "pid=,ppid=,pgid=,rss=,etime=,stat=,command="],
    5000,
  );
  const processes = parsePsOutput(psOutput).filter((process) =>
    /(node|npm|vite|esbuild|tauri|pivan|repohub-gui|tailwindcss-language-server)/i.test(
      process.command,
    ),
  );
  for (const process of processes) {
    process.cwd = parseLsofCwd(
      commandOutput("lsof", ["-a", "-p", String(process.pid), "-d", "cwd", "-Fn"]),
    );
    process.ports = parseLsofListeningPorts(
      commandOutput("lsof", ["-Pan", "-p", String(process.pid), "-iTCP", "-sTCP:LISTEN", "-FnP"]),
    );
    process.kind = processKind(process);
  }
  return processes;
}

function sendTerm(plan) {
  const results = [];
  for (const item of plan) {
    try {
      process.kill(item.pid, "SIGTERM");
      results.push({ ...item, ok: true });
    } catch (error) {
      results.push({
        ...item,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }
  const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const harnessRoot = resolve(
    options.harnessRoot ||
      process.env.PIVAN_WORKSPACE_ROOT ||
      findHarnessRoot(repoRoot) ||
      resolve(repoRoot, "../.."),
  );
  const normalized = {
    ...options,
    harnessRoot,
    repoRoot: resolve(options.repoRoot || defaultRepositoryRoot()),
    worktreeRoot: resolve(options.worktreeRoot || defaultWorktreeRoot()),
  };

  const processes = collectProcesses();
  const taskStates = buildTaskStateMap(processes, normalized);
  const groups = groupProcesses(processes, normalized);
  const classifiedGroups = classifyGroups(groups, { ...normalized, taskStates });
  const summary = summarizeGroups(groups, classifiedGroups);
  const plan = cleanupPlan(classifiedGroups);
  const output = { summary, groups: classifiedGroups, cleanupPlan: plan };

  if (normalized.mode === "cleanup") {
    if (normalized.execute) output.cleanupResults = sendTerm(plan);
    if (normalized.json) console.log(JSON.stringify(output, null, 2));
    else {
      console.log(formatInventory(classifiedGroups, summary));
      console.log(`Cleanup plan: ${plan.length} PID(s)`);
      for (const item of plan)
        console.log(
          `  ${normalized.execute ? "TERM" : "WOULD_TERM"} pid=${item.pid} ${item.groupId}`,
        );
      if (normalized.execute) {
        for (const item of output.cleanupResults) {
          console.log(
            `${item.ok ? "OK" : "ERROR"} term pid=${item.pid}${item.error ? ` ${item.error}` : ""}`,
          );
        }
      } else {
        console.log(
          "Dry run only. Re-run cleanup with --execute to stop classified stale processes.",
        );
      }
    }
    return;
  }

  if (normalized.json) console.log(JSON.stringify(output, null, 2));
  else console.log(formatInventory(classifiedGroups, summary));
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
