import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";

export function parsePsOutput(stdout) {
  return stdout
    .split(/\r?\n/)
    .map((line) => {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/);
      if (!match) return null;
      const [, pid, ppid, pgid, rssKb, etime, stat, command] = match;
      return {
        pid: Number(pid),
        ppid: Number(ppid),
        pgid: Number(pgid),
        rssKb: Number(rssKb),
        etime,
        stat,
        command,
        cwd: "",
        ports: [],
      };
    })
    .filter((row) => row && Number.isFinite(row.pid) && Number.isFinite(row.ppid));
}

export function parseLsofCwd(stdout) {
  const match = stdout.split(/\r?\n/).find((line) => line.startsWith("n"));
  return match ? match.slice(1) : "";
}

export function parseLsofListeningPorts(stdout) {
  const ports = new Set();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith("n")) continue;
    const match = line.match(/:(\d+) \(LISTEN\)$/);
    if (match) ports.add(Number(match[1]));
  }
  return [...ports].sort((a, b) => a - b);
}

export function processKind(process) {
  const text = `${process.cwd || ""} ${process.command || ""}`.toLowerCase();
  if (text.includes("tailwindcss-language-server") || text.includes("intellij")) {
    return "preserve-tailwind-language-server";
  }
  if (text.includes("pivan.app/contents/macos/pivan")) return "production-pivan";
  if (
    text.includes("pivan.app/contents/macos/repohub-gui") ||
    text.includes("pivan gui.app/contents/macos/repohub-gui")
  ) {
    return "legacy-production-pivan";
  }
  if (text.includes("tauri dev") || text.includes("npm exec tauri")) return "tauri-dev-launcher";
  if (text.includes("/vite") || text.includes(" npm run dev") || text.endsWith("npm run dev")) {
    return "vite-dev";
  }
  if (text.includes("esbuild")) return "esbuild-service";
  if (text.includes("target/debug/pivan")) return "debug-pivan";
  if (text.includes("target/debug/repohub-gui")) return "legacy-debug-pivan";
  if (text.includes("repohub-gui")) return "repo-related-other";
  return "other";
}

export function defaultRepositoriesRoot() {
  return resolve(
    process.env.PIVAN_REPOSITORIES_ROOT ||
      resolve(homedir(), "Library/Application Support/com.pivan.app/repositories"),
  );
}

export function defaultRepositoryRoot(repoName = "pivan") {
  return resolve(defaultRepositoriesRoot(), repoName);
}

export function defaultWorktreeRoot() {
  return resolve(homedir(), "Library/Application Support/com.pivan.app/worktrees/pivan");
}

function worktreeRoots(options = {}) {
  return [
    options.worktreeRoot,
    defaultWorktreeRoot(),
    "repos/_worktrees/pivan",
    "repos/_worktrees/repohub-gui",
  ].filter((value, index, values) => value && values.indexOf(value) === index);
}

export function extractWorktreeSlug(process, options = {}) {
  const text = `${process.cwd || ""} ${process.command || ""}`;
  for (const worktreeRoot of worktreeRoots(options)) {
    const idx = text.indexOf(`${worktreeRoot}/`);
    if (idx >= 0) {
      const rest = text.slice(idx + worktreeRoot.length + 1);
      const slug = rest.split(/[\s/]/)[0];
      if (slug) return slug;
    }
  }
  const eMatch = text.match(/\b(e[0-9]{4}-t[0-9]{3,4}[^\s/]*)/i);
  if (eMatch) return eMatch[1];
  const tMatch = text.match(/\b(T[0-9]{3,4}[^\s/]*)/);
  if (tMatch) return tMatch[1];
  return "";
}

export function extractTaskId(slug) {
  const match = slug.match(/(?:^|-)t([0-9]{3,4})(?:-|$)/i) || slug.match(/\bT([0-9]{3,4})(?:-|$)/);
  return match ? `T${match[1]}` : "";
}

export function isPivanGuiRelated(process, options = {}) {
  const text = `${process.cwd || ""} ${process.command || ""}`;
  const repoRoot = options.repoRoot || defaultRepositoryRoot();
  return (
    text.includes(repoRoot) ||
    worktreeRoots(options).some((worktreeRoot) => text.includes(worktreeRoot)) ||
    /(pivan|repohub-gui)-tauri-dev-[^\s/]+\.json/.test(text)
  );
}

function readChecklistStatus(checklistPath) {
  try {
    const text = readFileSync(checklistPath, "utf8");
    const match = text.match(/^## Status:\s*(.+)$/m) || text.match(/^\*\*Status:\*\*\s*(.+)$/m);
    return match ? match[1].trim() : "unknown";
  } catch {
    return "unknown";
  }
}

export function lookupTaskState(taskId, harnessRoot) {
  if (!taskId || !harnessRoot) return { taskId, status: "unknown", hasLock: false, taskPath: "" };
  try {
    const candidates = [];
    const epicsRoot = resolve(harnessRoot, "epics");
    if (/^T(?!0000)[0-9]{4}$/.test(taskId)) {
      for (const epic of readdirSync(epicsRoot, { withFileTypes: true })) {
        if (!epic.isDirectory() || !/^E[0-9]{4}-/.test(epic.name)) continue;
        for (const task of readdirSync(resolve(epicsRoot, epic.name), { withFileTypes: true })) {
          if (task.isDirectory() && task.name.startsWith(`${taskId}-`))
            candidates.push(resolve(epicsRoot, epic.name, task.name));
        }
      }
    } else {
      const file = resolve(harnessRoot, ".pivan/task-id-associations.json");
      if (realpathSync(file) !== file || statSync(file).size > 2 * 1024 * 1024)
        throw new Error("Unsafe association file");
      const aliases = JSON.parse(readFileSync(file, "utf8"));
      if (aliases.schemaVersion !== 1) throw new Error("Unsupported association schema");
      for (const [oldPath, newPath] of Object.entries(aliases.paths ?? {})) {
        const match = /^epics\/(E[0-9]{4}-[a-z0-9-]+)\/(T[0-9]{3})-([a-z0-9-]+)$/.exec(oldPath);
        if (
          !match ||
          match[2] !== taskId ||
          newPath !== `epics/${match[1]}/T0${taskId.slice(1)}-${match[3]}`
        )
          continue;
        const taskPath = resolve(harnessRoot, newPath);
        if (realpathSync(taskPath) === taskPath) candidates.push(taskPath);
      }
    }
    if (candidates.length !== 1) return { taskId, status: "unknown", hasLock: false, taskPath: "" };
    const taskPath = candidates[0];
    const versions = readdirSync(taskPath)
      .map((name) => /^v(\d+)$/.exec(name))
      .filter(Boolean)
      .sort((a, b) => Number(b[1]) - Number(a[1]));
    const versionName = versions[0]?.[0] || "v1";
    return {
      taskId,
      status: readChecklistStatus(
        existsSync(resolve(taskPath, "checklist.md"))
          ? resolve(taskPath, "checklist.md")
          : resolve(taskPath, versionName, "checklist.md"),
      ),
      hasLock: existsSync(resolve(taskPath, ".lock")),
      taskPath,
    };
  } catch {
    return { taskId, status: "unknown", hasLock: false, taskPath: "" };
  }
}

export function buildTaskStateMap(processes, options = {}) {
  const map = new Map();
  for (const process of processes) {
    const slug = extractWorktreeSlug(process, options);
    const taskId = extractTaskId(slug);
    if (taskId && !map.has(taskId)) map.set(taskId, lookupTaskState(taskId, options.harnessRoot));
  }
  return map;
}

export function groupProcesses(processes, options = {}) {
  const related = processes
    .filter(
      (process) =>
        isPivanGuiRelated(process, options) || processKind(process).startsWith("preserve-"),
    )
    .map((process) => ({
      ...process,
      kind: process.kind || processKind(process),
      worktree: process.worktree || extractWorktreeSlug(process, options),
    }));
  const byPgid = new Map();
  for (const process of related) {
    const key = Number.isFinite(process.pgid) && process.pgid > 0 ? process.pgid : process.pid;
    if (!byPgid.has(key)) byPgid.set(key, []);
    byPgid.get(key).push(process);
  }
  return [...byPgid.entries()].map(([pgid, groupProcesses]) => {
    const taskIds = [
      ...new Set(groupProcesses.map((p) => extractTaskId(p.worktree)).filter(Boolean)),
    ].sort();
    return {
      id: `pgid:${pgid}`,
      pgid,
      processes: groupProcesses.sort((a, b) => a.pid - b.pid),
      taskIds,
      worktrees: [...new Set(groupProcesses.map((p) => p.worktree).filter(Boolean))].sort(),
      ports: [...new Set(groupProcesses.flatMap((p) => p.ports || []))].sort((a, b) => a - b),
      rssKb: groupProcesses.reduce((sum, p) => sum + (p.rssKb || 0), 0),
    };
  });
}

function statusLooksClosed(status) {
  return status.includes("✅ Done") || status.includes("❌ Cancelled");
}

export function classifyGroup(group, options = {}) {
  const currentTaskId = options.currentTaskId || "";
  const taskStates = options.taskStates || new Map();
  const kinds = new Set(group.processes.map((process) => process.kind || processKind(process)));
  const commands = group.processes.map((process) => process.command || "");
  const hasProduction =
    kinds.has("production-pivan") ||
    kinds.has("legacy-production-pivan") ||
    commands.some((cmd) => cmd.includes("Pivan.app"));
  const hasLanguageServer = kinds.has("preserve-tailwind-language-server");
  const hasRepoRelated = group.processes.some((process) => isPivanGuiRelated(process, options));
  const hasCurrentTask =
    group.taskIds.includes(currentTaskId) ||
    group.worktrees.some((slug) => slug.includes(currentTaskId.toLowerCase()));
  const hasDevKind = [...kinds].some((kind) =>
    [
      "tauri-dev-launcher",
      "vite-dev",
      "esbuild-service",
      "debug-pivan",
      "legacy-debug-pivan",
    ].includes(kind),
  );
  const hasOrphanDevWrapper = group.processes.some((process) => {
    const cmd = process.command || "";
    return (
      process.ppid === 1 && /(npm run dev|npm exec tauri dev|npx tauri dev|tauri dev)/.test(cmd)
    );
  });
  const hasTauriConfig = commands.some((cmd) =>
    /(pivan|repohub-gui)-tauri-dev-[^\s/]+\.json/.test(cmd),
  );

  const reasons = [];
  if (hasProduction)
    return { classification: "preserve", reasons: ["production Pivan app process"] };
  if (hasLanguageServer)
    return { classification: "preserve", reasons: ["IDE/Tailwind language server"] };
  if (!hasRepoRelated) return { classification: "preserve", reasons: ["not Pivan related"] };
  if (hasCurrentTask) return { classification: "preserve", reasons: ["current task worktree"] };

  for (const taskId of group.taskIds) {
    const state = taskStates.get(taskId);
    if (!state || state.status === "unknown") {
      return { classification: "ambiguous", reasons: [`${taskId} task status is unknown`] };
    }
    if (state.hasLock)
      return { classification: "preserve", reasons: [`${taskId} has an active lock`] };
    if (!statusLooksClosed(state.status)) {
      return { classification: "preserve", reasons: [`${taskId} status is ${state.status}`] };
    }
    reasons.push(`${taskId} status is ${state.status}`);
  }

  if (hasDevKind && (hasOrphanDevWrapper || hasTauriConfig)) {
    reasons.push(
      hasOrphanDevWrapper
        ? "orphaned dev wrapper has PPID=1"
        : "tauri dev config path identifies isolated dev group",
    );
    return { classification: "stale", reasons };
  }

  if (hasDevKind)
    return {
      classification: "ambiguous",
      reasons: ["Pivan dev process without a safe stale signal"],
    };
  return {
    classification: "preserve",
    reasons: ["Pivan related but not a dev-server cleanup target"],
  };
}

export function summarizeGroups(groups, classifiedGroups) {
  const summary = {
    groups: groups.length,
    processes: groups.reduce((sum, group) => sum + group.processes.length, 0),
    rssKb: groups.reduce((sum, group) => sum + group.rssKb, 0),
    staleGroups: 0,
    staleProcesses: 0,
    staleRssKb: 0,
    preserveGroups: 0,
    ambiguousGroups: 0,
  };
  for (const group of classifiedGroups) {
    if (group.classification === "stale") {
      summary.staleGroups += 1;
      summary.staleProcesses += group.processes.length;
      summary.staleRssKb += group.rssKb;
    } else if (group.classification === "ambiguous") summary.ambiguousGroups += 1;
    else summary.preserveGroups += 1;
  }
  return summary;
}

export function formatInventory(classifiedGroups, summary) {
  const lines = [
    "Pivan dev process audit",
    `SUMMARY groups=${summary.groups} processes=${summary.processes} rss_mib=${(summary.rssKb / 1024).toFixed(1)} stale_groups=${summary.staleGroups} stale_processes=${summary.staleProcesses} stale_rss_mib=${(summary.staleRssKb / 1024).toFixed(1)} preserve_groups=${summary.preserveGroups} ambiguous_groups=${summary.ambiguousGroups}`,
  ];
  for (const group of classifiedGroups.sort((a, b) => a.pgid - b.pgid)) {
    lines.push("");
    lines.push(
      `${group.classification.toUpperCase()} ${group.id} pids=${group.processes.map((p) => p.pid).join(",")} rss_mib=${(group.rssKb / 1024).toFixed(1)} worktrees=${group.worktrees.join(",") || "none"} tasks=${group.taskIds.join(",") || "none"} ports=${group.ports.join(",") || "none"}`,
    );
    lines.push(`  reasons: ${group.reasons.join("; ")}`);
    for (const process of group.processes) {
      lines.push(
        `  - pid=${process.pid} ppid=${process.ppid} kind=${process.kind} rss_mib=${((process.rssKb || 0) / 1024).toFixed(1)} cwd=${process.cwd || "?"} cmd=${(process.command || "").slice(0, 180)}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

export function cleanupPlan(classifiedGroups) {
  const stale = classifiedGroups.filter((group) => group.classification === "stale");
  return stale.flatMap((group) =>
    [...group.processes]
      .sort((a, b) => b.pid - a.pid)
      .map((process) => ({
        pid: process.pid,
        pgid: group.pgid,
        signal: "TERM",
        groupId: group.id,
      })),
  );
}

export function classifyGroups(groups, options = {}) {
  return groups.map((group) => ({ ...group, ...classifyGroup(group, options) }));
}

export function scriptName() {
  return basename(new URL(import.meta.url).pathname);
}
