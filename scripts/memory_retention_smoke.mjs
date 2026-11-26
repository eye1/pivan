#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sample } from "./session_lifecycle_memory_profile.mjs";
import {
  createProfilingBridge,
  DEFAULT_RUN_MS,
  integer,
  reserveReport,
  validateWorkload,
} from "./profiling_bridge.mjs";

const TAB_IDS = [
  "session",
  "general",
  "plan",
  "tech-spec",
  "checklist",
  "friction",
  "smoke-screenshots",
  "diff",
  "git",
  "ai",
  "details",
  "trace",
];
const TAB_LABELS = { session: "Session", general: "Indicators", ai: "Debug", diff: "Diff" };

// Tech Spec, Friction and Smoke appear in the rail only when the task has that content.
const OPTIONAL_TABS = {
  "tech-spec": "techSpec",
  friction: "friction",
  "smoke-screenshots": "smoke",
};

export function cockpitTabIndex(tab, present) {
  const index = TAB_IDS.filter(
    (id) => !(id in OPTIONAL_TABS) || present[OPTIONAL_TABS[id]],
  ).indexOf(tab);
  if (index < 0) throw new Error("unsupported cockpit tab");
  return index;
}

export function parseArgs(argv) {
  const options = {
    port: process.env.PIVAN_DEV_BRIDGE_PORT || process.env.PIVAN_SMOKE_BRIDGE_PORT || null,
    out: "",
    expectedAppIdentity: "",
    authorizeWorkload: false,
    maxDurationMs: DEFAULT_RUN_MS,
    settleMs: 750,
    diffPath: "",
  };
  const args = [...argv];
  while (args.length) {
    const arg = args.shift();
    if (arg === "--port") options.port = integer(args.shift(), "--port", 1, 65535);
    else if (arg === "--out") options.out = args.shift() || "";
    else if (arg === "--expected-app-identity") options.expectedAppIdentity = args.shift() || "";
    else if (arg === "--authorize-workload") options.authorizeWorkload = true;
    else if (arg === "--max-duration-ms")
      options.maxDurationMs = integer(args.shift(), arg, 1, 2_147_483_647);
    else if (arg === "--settle-ms") options.settleMs = integer(args.shift(), arg, 0, 2_147_483_647);
    else if (arg === "--diff-path") options.diffPath = args.shift() || "";
    else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node scripts/memory_retention_smoke.mjs --port <port> --expected-app-identity <pid:birth> --authorize-workload --out <new-private-file> [--diff-path <file>] [--settle-ms <ms>] [--max-duration-ms <ms>]

Drives Cockpit surfaces and optionally an owned editor diff on an exclusively controlled full-bridge fixture. Not read-only production profiling.
No default port/report; an explicitly configured bridge-port environment variable is accepted.
Run budget defaults to 15 minutes; requests 25 seconds / 2 MiB. Failures do not cancel target work or automatically clean up UI.`);
      process.exit(0);
    } else throw new Error(`unknown argument: ${arg}`);
  }
  validateWorkload(options);
  options.port = integer(options.port, "--port", 1, 65535);
  if (options.settleMs * (options.diffPath ? 8 : 6) >= options.maxDurationMs)
    throw new Error("planned waits exceed run duration");
  return options;
}

export async function runRetentionSmoke(options) {
  validateWorkload(options);
  const finish = reserveReport(options.out);
  const bridge = createProfilingBridge(options);
  const samples = [];
  const actions = [];
  let initialTabIds = new Set();
  const record = async (label, extra = {}, expectedTab) => {
    const point = await sample(bridge, label, extra);
    if (expectedTab) {
      const labelText = String(point.dom.cockpitActiveTab ?? "").replace(/^[^\p{L}]*/u, "");
      if (!new RegExp(`^${TAB_LABELS[expectedTab]}(?:\\d+)?$`).test(labelText))
        throw new Error("cockpit tab readback did not match; no qualified sample");
    }
    samples.push(point);
  };
  try {
    actions.push({ action: "health", health: await bridge.admit() });
    if (options.diffPath) {
      const state = await bridge.command({ type: "get-state", responseTimeoutMs: 20_000 });
      if (
        !Array.isArray(state.tabs) ||
        state.tabs.some(
          (tab) => typeof tab?.id !== "string" || ["git-diff", "agent-diff"].includes(tab.kind),
        )
      )
        throw new Error("diff workload requires known tab identities and no existing diff tabs");
      initialTabIds = new Set(state.tabs.map((tab) => tab.id));
      if (initialTabIds.size !== state.tabs.length)
        throw new Error("ambiguous initial diff tab state");
    }
    await bridge.command({ type: "open-cockpit", responseTimeoutMs: 10_000 });
    await bridge.command({
      type: "wait-for-selector",
      selector: ".task-cockpit-tab",
      timeoutMs: 10_000,
      responseTimeoutMs: 11_000,
    });
    const present = {
      techSpec: await bridge.hasText(".task-cockpit-tabs", "Tech Spec"),
      friction: await bridge.hasText(".task-cockpit-tabs", "Friction"),
      smoke: await bridge.hasText(".task-cockpit-tabs", "Smoke"),
    };
    await bridge.wait(options.settleMs);
    await record("cockpit-open");
    const switchTab = async (tab) => {
      await bridge.command({
        type: "click-selector",
        selector: ".task-cockpit-tab",
        index: cockpitTabIndex(tab, present),
        responseTimeoutMs: 10_000,
      });
      await bridge.wait(options.settleMs);
      await record(`cockpit-${tab}`, { cockpitTab: tab }, tab);
    };
    for (const tab of ["session", "general", "ai", "session"]) await switchTab(tab);
    if (options.diffPath) {
      await bridge.command({
        type: "open-git-diff",
        path: resolve(options.diffPath),
        responseTimeoutMs: 10_000,
      });
      await bridge.wait(options.settleMs);
      const opened = await bridge.command({ type: "get-state", responseTimeoutMs: 20_000 });
      const created = Array.isArray(opened.tabs)
        ? opened.tabs.filter((tab) => !initialTabIds.has(tab?.id))
        : [];
      const ownedDiff = created[0];
      if (
        created.length !== 1 ||
        typeof ownedDiff?.id !== "string" ||
        ownedDiff.kind !== "git-diff" ||
        opened.activeTabId !== ownedDiff.id
      )
        throw new Error(
          "diff did not create and activate one uniquely owned tab; no close attempted",
        );
      await record("editor-diff-open");
      const current = await bridge.command({ type: "get-state", responseTimeoutMs: 20_000 });
      if (
        current.activeTabId !== ownedDiff.id ||
        !Array.isArray(current.tabs) ||
        !current.tabs.some((tab) => tab?.id === ownedDiff.id && tab.kind === "git-diff")
      )
        throw new Error("diff active tab changed; no close attempted");
      // These readbacks require exclusive fixture control; they are not an atomic UI lock.
      const closed = await bridge.command({ type: "close-active-tab", responseTimeoutMs: 10_000 });
      if (closed.closed !== 1 || closed.tabId !== ownedDiff.id)
        throw new Error("diff close acknowledgement did not match owned tab; target state unknown");
      await bridge.wait(options.settleMs);
      await record("editor-diff-closed");
    }
    await switchTab("diff");
    const report = {
      schemaVersion: "pivan.memory-retention.v3",
      ok: true,
      generatedAt: new Date().toISOString(),
      bridgePort: options.port,
      settleMs: options.settleMs,
      maxDurationMs: options.maxDurationMs,
      diffRequested: Boolean(options.diffPath),
      actions,
      samples,
      policyBoundary: {
        interpretation: "Surface/footprint proxies are not native ownership or a leak proof.",
        privacy:
          "Projected summaries only; no raw state/DOM, paths, transcript or session IDs. Build/process identities remain private.",
        targetControl:
          "Requires exclusive fixture control. Identity/readback checks are not an atomic lock against other actors.",
      },
    };
    finish(report);
    return report;
  } catch (error) {
    finish({
      schemaVersion: "pivan.memory-retention.v3",
      ok: false,
      actions,
      samples,
      error: error instanceof Error ? error.message : "profiling failed",
      cleanup: "No automatic close/retry; reconcile target state before continuing.",
    });
    throw error;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const report = await runRetentionSmoke(options);
  console.log(`memory retention smoke wrote ${options.out}`);
  for (const point of report.samples)
    console.log(
      `${point.label}: footprint=${point.memory.attributionStatus === "verified" && point.memory.footprint.status === "available" ? point.memory.footprint.totalKb : "unknown"}KiB elements=${point.dom.totalElements ?? "unknown"} hidden=${point.dom.hiddenElements ?? "unknown"}`,
    );
}

const invokedPath = process.argv[1] ?? "";
if (invokedPath && fileURLToPath(import.meta.url) === resolve(invokedPath)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "profiling failed");
    process.exit(1);
  });
}
