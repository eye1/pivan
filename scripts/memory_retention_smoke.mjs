#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { summarizeSample } from "./session_lifecycle_memory_profile.mjs";

const COCKPIT_TAB_INDEX = {
  session: 0,
  general: 1,
  checklist: 2,
  trace: 3,
  friction: 4,
  plan: 5,
  diff: 6,
  ai: 7,
  details: 8,
};

function parseArgs(argv) {
  const options = {
    port: Number(process.env.PIVAN_DEV_BRIDGE_PORT || process.env.PIVAN_SMOKE_BRIDGE_PORT || 17654),
    out: "tmp/memory-retention-smoke.json",
    settleMs: 750,
    diffPath: "",
  };
  const args = [...argv];
  while (args.length) {
    const arg = args.shift();
    if (arg === "--port") options.port = Number(args.shift());
    else if (arg === "--out") options.out = args.shift() || options.out;
    else if (arg === "--settle-ms") options.settleMs = Number(args.shift());
    else if (arg === "--diff-path") options.diffPath = args.shift() || "";
    else if (arg === "--help" || arg === "-h") {
      console.log(
        `Usage: node scripts/memory_retention_smoke.mjs [--port <port>] [--out <path>] [--diff-path <path>] [--settle-ms <ms>]\n\nRecords memory + DOM/surface proxies via the Pivan dev bridge while switching\nCockpit Session/General/AI Trace/Diff and optional editor diff surfaces.`,
      );
      process.exit(0);
    } else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isFinite(options.port) || options.port <= 0) throw new Error("invalid --port");
  if (!Number.isFinite(options.settleMs) || options.settleMs < 0)
    throw new Error("invalid --settle-ms");
  return options;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function command(baseUrl, payload) {
  const response = await fetch(`${baseUrl}/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { ok: false, raw: text };
  }
  if (!response.ok || body.ok === false) {
    throw new Error(
      `${payload.type} failed (${response.status}): ${JSON.stringify(body).slice(0, 1000)}`,
    );
  }
  return body.result ?? body;
}

async function sample(baseUrl, label, extra = {}) {
  const state = await command(baseUrl, { type: "get-state", responseTimeoutMs: 20_000 });
  const memory = await command(baseUrl, { type: "get-memory", responseTimeoutMs: 20_000 });
  const dom = await command(baseUrl, { type: "get-dom-stats", responseTimeoutMs: 20_000 });
  return {
    label,
    capturedAt: new Date().toISOString(),
    ...extra,
    state,
    memory: summarizeSample({ memory: memory.memory ?? memory }).memory,
    dom: dom.dom ?? dom,
  };
}

async function switchCockpitTab(baseUrl, tab) {
  await command(baseUrl, {
    type: "click-selector",
    selector: ".task-cockpit-tab",
    index: COCKPIT_TAB_INDEX[tab],
    responseTimeoutMs: 10_000,
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const baseUrl = `http://127.0.0.1:${options.port}`;
  const samples = [];
  const actions = [];

  const health = await fetch(`${baseUrl}/health`).then((response) => response.json());
  actions.push({ action: "health", health });

  await command(baseUrl, { type: "open-cockpit", responseTimeoutMs: 10_000 });
  await command(baseUrl, {
    type: "wait-for-selector",
    selector: ".task-cockpit-tab",
    timeoutMs: 10_000,
    responseTimeoutMs: 11_000,
  });
  await sleep(options.settleMs);
  samples.push(await sample(baseUrl, "cockpit-open"));

  for (const tab of ["session", "general", "ai", "session"]) {
    await switchCockpitTab(baseUrl, tab);
    await sleep(options.settleMs);
    samples.push(await sample(baseUrl, `cockpit-${tab}`, { cockpitTab: tab }));
  }

  if (options.diffPath) {
    await command(baseUrl, {
      type: "open-git-diff",
      path: resolve(options.diffPath),
      responseTimeoutMs: 10_000,
    });
    await sleep(options.settleMs);
    samples.push(
      await sample(baseUrl, "editor-diff-open", { diffPath: resolve(options.diffPath) }),
    );
    await command(baseUrl, { type: "close-all-diff-tabs", responseTimeoutMs: 10_000 });
    await sleep(options.settleMs);
    samples.push(
      await sample(baseUrl, "editor-diff-closed", { diffPath: resolve(options.diffPath) }),
    );
  }

  await switchCockpitTab(baseUrl, "diff");
  await sleep(options.settleMs);
  samples.push(await sample(baseUrl, "cockpit-diff", { cockpitTab: "diff" }));

  const report = {
    schemaVersion: "pivan.memory-retention.v2",
    ok: true,
    generatedAt: new Date().toISOString(),
    bridgePort: options.port,
    settleMs: options.settleMs,
    actions,
    samples,
    policyBoundary: {
      stablePlateauAccepted:
        "This smoke records process buckets and mounted/hidden surface proxies; it does not fail solely on a stable WebKit plateau.",
      intrusiveProfiling:
        "No production relaunch, root footprint, MallocStackLogging, or Instruments capture is performed by this helper.",
    },
  };
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`memory retention smoke wrote ${options.out}`);
  for (const sample of samples) {
    const memory = sample.memory;
    const dom = sample.dom;
    console.log(
      `${sample.label}: footprint=${memory.footprint.status === "available" && memory.attributionStatus === "verified" ? memory.footprint.totalKb : "unknown"}KiB webContentCount=${memory.webContent.count} directPiCount=${memory.directPiChildren.count} defunctPi=${memory.defunctDirectPiChildren} elements=${dom.totalElements} hidden=${dom.hiddenElements} activeCockpit=${dom.cockpit?.activeTab ?? "n/a"}`,
    );
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
