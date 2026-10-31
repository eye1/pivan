#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createProfilingBridge,
  DEFAULT_RUN_MS,
  integer,
  reserveReport,
  validateWorkload,
} from "./profiling_bridge.mjs";

const DEFAULT_POST_CLOSE_MS = [30_000, 120_000];
const DEFAULT_THRESHOLD_KB = 50 * 1024;
const DEFAULT_PER_CYCLE_KB = 10 * 1024;

function parseNumber(value, name) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`invalid ${name}`);
  return parsed;
}

function parseInteger(value, name) {
  return integer(value, name, 0, 2_147_483_647);
}

function parseDelayList(value) {
  if (!value.trim()) return [];
  return value.split(",").map((part) => {
    const delay = parseInteger(part.trim(), "post-close-ms");
    if (delay < 0) throw new Error("post-close-ms delays must be non-negative");
    return delay;
  });
}

export function parseArgs(argv) {
  const options = {
    port: process.env.PIVAN_DEV_BRIDGE_PORT || process.env.PIVAN_SMOKE_BRIDGE_PORT || null,
    out: "",
    expectedAppIdentity: "",
    authorizeWorkload: false,
    maxDurationMs: DEFAULT_RUN_MS,
    cycles: 3,
    settleMs: 1_000,
    openSettleMs: 2_000,
    promptSettleMs: 2_000,
    closeSettleMs: 2_000,
    postCloseMs: DEFAULT_POST_CLOSE_MS,
    growthThresholdKb: DEFAULT_THRESHOLD_KB,
    perCycleGrowthKb: DEFAULT_PER_CYCLE_KB,
    prompt: "/name LifecycleProfile",
  };
  const args = [...argv];
  while (args.length) {
    const arg = args.shift();
    if (arg === "--port") options.port = parseInteger(args.shift() ?? "", "port");
    else if (arg === "--out") options.out = args.shift() || options.out;
    else if (arg === "--expected-app-identity") options.expectedAppIdentity = args.shift() || "";
    else if (arg === "--authorize-workload") options.authorizeWorkload = true;
    else if (arg === "--max-duration-ms")
      options.maxDurationMs = parseInteger(args.shift() ?? "", "max-duration-ms");
    else if (arg === "--cycles") options.cycles = parseInteger(args.shift() ?? "", "cycles");
    else if (arg === "--settle-ms")
      options.settleMs = parseInteger(args.shift() ?? "", "settle-ms");
    else if (arg === "--open-settle-ms")
      options.openSettleMs = parseInteger(args.shift() ?? "", "open-settle-ms");
    else if (arg === "--prompt-settle-ms")
      options.promptSettleMs = parseInteger(args.shift() ?? "", "prompt-settle-ms");
    else if (arg === "--close-settle-ms")
      options.closeSettleMs = parseInteger(args.shift() ?? "", "close-settle-ms");
    else if (arg === "--post-close-ms") options.postCloseMs = parseDelayList(args.shift() ?? "");
    else if (arg === "--growth-threshold-kb")
      options.growthThresholdKb = parseNumber(args.shift() ?? "", "growth-threshold-kb");
    else if (arg === "--per-cycle-growth-kb")
      options.perCycleGrowthKb = parseNumber(args.shift() ?? "", "per-cycle-growth-kb");
    else if (arg === "--prompt") options.prompt = args.shift() || options.prompt;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        `Usage: node scripts/session_lifecycle_memory_profile.mjs [options]\n\nExplicitly authorized full-bridge fixture workload: opens a Pi session, sends the configured prompt and closes only its returned session identity,\nwaits for configured settle windows, and writes memory/DOM/session diagnostics.\n\nOptions:\n  --authorize-workload         Required: authorize exclusive fixture UI/session control\n  --expected-app-identity <id> Required qualified app pid:birth identity\n  --port <port>                 Qualified bridge port (or explicit bridge-port env; no default)\n  --out <path>                  Required new private JSON report (never overwritten)\n  --max-duration-ms <ms>        Cooperative run budget (default 900000); requests25s/2MiB\n  --cycles <n>                  Session lifecycle cycles (1–100; default 3)\n  --settle-ms <ms>              Baseline settle before first sample (default 1000)\n  --open-settle-ms <ms>         Wait after opening a session (default 2000)\n  --prompt-settle-ms <ms>       Wait after sending prompt (default 2000)\n  --close-settle-ms <ms>        Wait after closing active session (default 2000)\n  --post-close-ms <a,b,c>       Up to10 sequential extra waits (default30000,120000); elapsed time is recorded\n  --prompt <text>               Default local /name; custom prompts may invoke real providers/tools\n  --growth-threshold-kb <kb>    Net-growth threshold for classification\n  --per-cycle-growth-kb <kb>    Per-cycle monotonic-growth threshold`,
      );
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  validateWorkload(options);
  options.port = integer(options.port, "--port", 1, 65535);
  integer(options.cycles, "--cycles", 1, 100);
  for (const [name, value] of [
    ["settle-ms", options.settleMs],
    ["open-settle-ms", options.openSettleMs],
    ["prompt-settle-ms", options.promptSettleMs],
    ["close-settle-ms", options.closeSettleMs],
  ]) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} must be non-negative`);
  }
  if (options.postCloseMs.length > 10) throw new Error("at most 10 post-close waits are supported");
  const plannedMs =
    options.settleMs +
    options.cycles *
      (options.openSettleMs +
        options.promptSettleMs +
        options.closeSettleMs +
        options.postCloseMs.reduce((sum, ms) => sum + ms, 0));
  if (plannedMs >= options.maxDurationMs) throw new Error("planned waits exceed run duration");
  return options;
}

function bucketSummary(bucket) {
  return { count: bucket?.count ?? null };
}

function footprintBucketSummary(bucket) {
  return {
    count: bucket?.count ?? null,
    totalKb: bucket?.totalKb ?? null,
    largestKb: bucket?.largestKb ?? null,
  };
}

export function summarizeSample(raw) {
  const memory = raw.memory ?? {};
  const dom = raw.dom ?? {};
  const lifecycle = dom.lifecycle ?? {};
  const about = raw.about ?? {};
  return {
    label: raw.label,
    cycle: raw.cycle ?? null,
    phase: raw.phase,
    settleMs: raw.settleMs ?? null,
    capturedAt: raw.capturedAt,
    build: {
      version: about.version ?? null,
      buildMode: about.buildMode ?? null,
      commitSha: about.commitSha ?? null,
      devInstanceId: about.devInstanceId ?? null,
      devPort: about.devPort ?? null,
      devBridgePort: about.devBridgePort ?? null,
      pid: about.pid ?? memory.appPid ?? null,
    },
    memory: {
      appIdentity: memory.appIdentity ?? null,
      sampleId: memory.sampleId ?? null,
      measuredAtMs: memory.measuredAtMs ?? null,
      attributionStatus: memory.attributionStatus ?? "unavailable",
      webContent: bucketSummary(memory.webContent),
      webKitGpu: bucketSummary(memory.webKitGpu),
      webKitNetworking: bucketSummary(memory.webKitNetworking),
      directPiChildren: bucketSummary(memory.directPiChildren),
      defunctDirectPiChildren: memory.defunctDirectPiChildren ?? null,
      otherDirectChildren: bucketSummary(memory.otherDirectChildren),
      footprint: {
        status: memory.footprintStatus ?? "not_collected",
        totalKb: memory.footprintTotalKb ?? null,
        appKb: memory.appFootprintKb ?? null,
        helperStatus: memory.diagnosticFootprintStatus ?? "unavailable",
        ageMs: memory.footprintAgeMs ?? null,
        durationMs: memory.footprintDurationMs ?? null,
        webContent: footprintBucketSummary(memory.webContentFootprint),
        webKitGpu: footprintBucketSummary(memory.webKitGpuFootprint),
        webKitNetworking: footprintBucketSummary(memory.webKitNetworkingFootprint),
      },
    },
    dom: {
      totalElements: dom.totalElements ?? null,
      hiddenElements: dom.hiddenElements ?? null,
      piSessions: {
        total: dom.piSessions?.total ?? null,
        visible: dom.piSessions?.visible ?? null,
        hidden: dom.piSessions?.hidden ?? null,
      },
      cockpitActiveTab: dom.cockpit?.activeTab ?? null,
      tabPanels: dom.tabPanels ?? null,
      editorSurfaces: Array.isArray(dom.editorSurfaces) ? dom.editorSurfaces.length : null,
      gitDiffViewers: dom.gitDiffViewers ?? null,
      agentDiffViewers: dom.agentDiffViewers ?? null,
    },
    lifecycle: {
      piRpcSessionCount: lifecycle.piRpcSessionCount ?? null,
      connectedPiRpcSessions: lifecycle.connectedPiRpcSessions ?? null,
      runningPiRpcSessions: lifecycle.runningPiRpcSessions ?? null,
      activeQuestionCount: lifecycle.activeQuestionCount ?? null,
      sessionsWithErrors: lifecycle.sessionsWithErrors ?? null,
      registeredCockpitSessionCount: lifecycle.registeredCockpitSessionCount ?? null,
      displayedPiTabCount: lifecycle.displayedPiTabCount ?? null,
      harnessSessionActivityCount: lifecycle.harnessSessionActivityCount ?? null,
      cockpitSessionRecordCount: lifecycle.cockpitSessionRecordCount ?? null,
      diffRecordCount: lifecycle.diffRecordCount ?? null,
      diffSessionIndexCount: lifecycle.diffSessionIndexCount ?? null,
      activityLogEntryCount: lifecycle.activityLogEntryCount ?? null,
      activityLogEstimatedChars: lifecycle.activityLogEstimatedChars ?? null,
    },
  };
}

export async function sample(bridge, label, extra = {}) {
  const [memory, dom, about] = await Promise.all([
    bridge.command({ type: "get-memory", responseTimeoutMs: 20_000 }),
    bridge.command({ type: "get-dom-stats", responseTimeoutMs: 20_000 }),
    bridge.command({ type: "get-about-info", responseTimeoutMs: 20_000 }),
  ]);
  const result = summarizeSample({
    label,
    capturedAt: new Date().toISOString(),
    memory: memory.memory ?? memory,
    dom: dom.dom ?? dom,
    about: about.about ?? about,
    ...extra,
  });
  bridge.verifySample(result);
  return result;
}

function longestCycleSamples(samples, phase) {
  const byCycle = new Map();
  for (const sample of samples.filter((candidate) => candidate.phase === phase)) {
    if (sample.cycle === null || sample.cycle === undefined) continue;
    const current = byCycle.get(sample.cycle);
    if (!current || (sample.settleMs ?? -1) >= (current.settleMs ?? -1)) {
      byCycle.set(sample.cycle, sample);
    }
  }
  return [...byCycle.values()].sort((left, right) => left.cycle - right.cycle);
}

function stableSamples(samples) {
  const settled = longestCycleSamples(samples, "settled");
  return settled.length ? settled : longestCycleSamples(samples, "closed");
}

function metricValue(sample, metric) {
  if (
    sample.memory.attributionStatus !== "verified" ||
    sample.memory.footprint?.status !== "available"
  )
    return null;
  if (metric === "webContentFootprintKb") return sample.memory.footprint.webContent.totalKb;
  if (metric === "appFootprintKb") return sample.memory.footprint.appKb;
  return sample.memory.footprint.totalKb;
}

function helperCountSignature(sample, metric) {
  if (metric === "appFootprintKb") return null;
  if (metric === "webContentFootprintKb") return `${sample.memory.webContent.count}`;
  return [
    sample.memory.webContent.count,
    sample.memory.webKitGpu.count,
    sample.memory.webKitNetworking.count,
  ].join("/");
}

export function closedLifecycleReleased(sample) {
  const lifecycle = sample.lifecycle ?? {};
  const piSessions = sample.dom?.piSessions ?? {};
  return [
    lifecycle.piRpcSessionCount,
    lifecycle.connectedPiRpcSessions,
    lifecycle.runningPiRpcSessions,
    lifecycle.activeQuestionCount,
    lifecycle.registeredCockpitSessionCount,
    lifecycle.displayedPiTabCount,
    lifecycle.harnessSessionActivityCount,
    lifecycle.cockpitSessionRecordCount,
    lifecycle.diffRecordCount,
    lifecycle.diffSessionIndexCount,
    lifecycle.activityLogEntryCount,
    piSessions.total,
  ].every((value) => Number.isFinite(value) && value === 0);
}

export function classifyMemoryTrend(samples, options = {}) {
  const metric = options.metric ?? "primaryFootprintKb";
  const growthThresholdKb = options.growthThresholdKb ?? DEFAULT_THRESHOLD_KB;
  const perCycleGrowthKb = options.perCycleGrowthKb ?? DEFAULT_PER_CYCLE_KB;
  const baseline = samples.find((sample) => sample.phase === "baseline") ?? samples[0] ?? null;
  const points = stableSamples(samples);
  if (!baseline || points.length < 2) {
    return {
      classification: "insufficient-data",
      metric,
      reason: "Need a baseline and at least two post-close settled samples.",
      points: points.length,
    };
  }
  if ([baseline, ...points].some((sample) => !Number.isFinite(metricValue(sample, metric)))) {
    return {
      classification: "insufficient-data",
      metric,
      reason: "Complete verified physical footprint unavailable; no numeric substitute.",
      points: points.length,
    };
  }
  const identities = new Set([baseline, ...points].map((sample) => sample.memory.appIdentity));
  if (
    identities.size !== 1 ||
    [...identities].some((identity) => typeof identity !== "string" || !identity.trim())
  ) {
    return {
      classification: "contaminated-helper-set",
      metric,
      reason: "App identity changed or is unavailable.",
      points: points.length,
    };
  }
  const sampleIds = [baseline, ...points].map((sample) => sample.memory.sampleId);
  if (
    sampleIds.some(
      (id) =>
        !((typeof id === "string" && id.trim()) || (typeof id === "number" && Number.isFinite(id))),
    ) ||
    new Set(sampleIds).size !== sampleIds.length
  ) {
    return {
      classification: "insufficient-data",
      metric,
      reason: "Cached footprint replays are not independent samples.",
      points: points.length,
    };
  }
  if (options.requireStableHelperCounts && metric !== "appFootprintKb") {
    const buckets =
      metric === "webContentFootprintKb"
        ? ["webContent"]
        : ["webContent", "webKitGpu", "webKitNetworking"];
    if (
      [baseline, ...points].some((point) =>
        buckets.some(
          (bucket) =>
            !Number.isInteger(point.memory[bucket]?.count) || point.memory[bucket].count < 0,
        ),
      )
    )
      return {
        classification: "insufficient-data",
        metric,
        reason: "Helper counts unavailable; no stable-cohort inference.",
        points: points.length,
      };
    const signatures = [baseline, ...points]
      .map((sample) => helperCountSignature(sample, metric))
      .filter((value) => value !== null);
    if (new Set(signatures).size > 1) {
      return {
        classification: "contaminated-helper-set",
        metric,
        reason: `WebKit helper counts changed during the run (${[...new Set(signatures)].join(
          " → ",
        )}); footprint totals do not describe a stable cohort.`,
        points: points.length,
        helperCountSignatures: signatures,
      };
    }
  }
  const values = points.map((sample) => metricValue(sample, metric));
  const deltas = values.slice(1).map((value, index) => value - values[index]);
  const netDeltaKb = values[values.length - 1] - values[0];
  const baselineDeltaKb = values[values.length - 1] - metricValue(baseline, metric);
  const maxDeltaWindowKb = Math.max(...values) - Math.min(...values);
  const positiveSteps = deltas.filter((delta) => delta > perCycleGrowthKb).length;
  const monotonic = deltas.length > 0 && positiveSteps === deltas.length;

  if (monotonic && netDeltaKb >= growthThresholdKb) {
    return {
      classification: "monotonic-growth",
      metric,
      reason: `Every settled cycle grew by more than ${perCycleGrowthKb}KB and net growth was ${netDeltaKb}KB.`,
      points: points.length,
      netDeltaKb,
      baselineDeltaKb,
      maxDeltaWindowKb,
      deltas,
    };
  }
  if (baselineDeltaKb <= 0 || Math.abs(baselineDeltaKb) <= growthThresholdKb / 2) {
    return {
      classification: "released",
      metric,
      reason: `Final settled sample returned within ${Math.round(growthThresholdKb / 2)}KB of baseline.`,
      points: points.length,
      netDeltaKb,
      baselineDeltaKb,
      maxDeltaWindowKb,
      deltas,
    };
  }
  if (maxDeltaWindowKb <= growthThresholdKb) {
    return {
      classification: "plateau",
      metric,
      reason: `Settled samples stayed within the ${growthThresholdKb}KB conservative plateau window.`,
      points: points.length,
      netDeltaKb,
      baselineDeltaKb,
      maxDeltaWindowKb,
      deltas,
    };
  }
  if (baselineDeltaKb > growthThresholdKb && points.every(closedLifecycleReleased)) {
    return {
      classification: "leak-candidate",
      metric,
      reason: `Final longest-settled growth was ${baselineDeltaKb}KB above baseline after session, activity, DOM, and record counters returned to zero.`,
      points: points.length,
      netDeltaKb,
      baselineDeltaKb,
      maxDeltaWindowKb,
      deltas,
    };
  }
  return {
    classification: "inconclusive",
    metric,
    reason:
      "Settled samples moved outside the plateau window but did not grow monotonically across cycles.",
    points: points.length,
    netDeltaKb,
    baselineDeltaKb,
    maxDeltaWindowKb,
    deltas,
  };
}

function fmtMb(kb) {
  if (!Number.isFinite(kb)) return "n/a";
  return `${Math.round(kb / 1024)}M`;
}

export function formatSampleTable(samples) {
  const headers = [
    "cycle",
    "phase",
    "web#",
    "foot",
    "webfp",
    "gpu",
    "gpu#",
    "pi",
    "defunct",
    "dom",
    "activity",
  ];
  const rows = samples.map((sample) => [
    sample.cycle ?? "-",
    sample.phase,
    String(sample.memory.webContent.count),
    sample.memory.attributionStatus === "verified" &&
    sample.memory.footprint?.status === "available"
      ? fmtMb(sample.memory.footprint.totalKb)
      : "n/a",
    sample.memory.attributionStatus === "verified" &&
    sample.memory.footprint?.status === "available"
      ? fmtMb(sample.memory.footprint.webContent.totalKb)
      : "n/a",
    sample.memory.footprint?.helperStatus === "available"
      ? fmtMb(sample.memory.footprint.webKitGpu.totalKb)
      : "n/a",
    String(sample.memory.webKitGpu.count),
    String(sample.memory.directPiChildren.count),
    String(sample.memory.defunctDirectPiChildren),
    `${sample.dom.totalElements}/${sample.dom.hiddenElements}`,
    `${sample.lifecycle.activityLogEntryCount}/${sample.lifecycle.activityLogEstimatedChars}`,
  ]);
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => String(row[index]).length)),
  );
  const line = (row) => row.map((cell, index) => String(cell).padStart(widths[index])).join("  ");
  return [line(headers), line(widths.map((width) => "-".repeat(width))), ...rows.map(line)].join(
    "\n",
  );
}

export async function runProfile(options) {
  validateWorkload(options);
  const finish = reserveReport(options.out);
  const bridge = createProfilingBridge(options);
  const actions = [];
  const samples = [];
  try {
    const health = await bridge.admit();
    actions.push({ action: "health", ok: true, bridgePort: options.port, health });
    await bridge.wait(options.settleMs);
    const baseline = await sample(bridge, "baseline", { phase: "baseline" });
    samples.push(baseline);
    if (!closedLifecycleReleased(baseline))
      throw new Error("workload requires a known empty fixture baseline");
    await bridge.command({ type: "open-cockpit", responseTimeoutMs: 10_000 });

    for (let cycle = 1; cycle <= options.cycles; cycle += 1) {
      const open = await bridge.command({ type: "open-pi-session", responseTimeoutMs: 20_000 });
      if (typeof open.sessionId !== "string" || !open.sessionId)
        throw new Error("session open did not return an owned session identity");
      actions.push({
        action: "open-pi-session",
        cycle,
        ok: true,
        returnedSession: Boolean(open.sessionId),
      });
      await bridge.wait(options.openSettleMs);
      samples.push(await sample(bridge, `cycle-${cycle}-opened`, { cycle, phase: "opened" }));

      const prompt = `${options.prompt} ${cycle}`.trim();
      await bridge.command({
        type: "send-pi-input",
        sessionId: open.sessionId,
        text: prompt,
        responseTimeoutMs: 20_000,
      });
      actions.push({
        action: "send-pi-input",
        cycle,
        ok: true,
        textLength: prompt.length,
        localSlashCommand: prompt.startsWith("/"),
      });
      await bridge.wait(options.promptSettleMs);
      samples.push(await sample(bridge, `cycle-${cycle}-prompted`, { cycle, phase: "prompted" }));

      await bridge.command({
        type: "close-pi-session",
        sessionId: open.sessionId,
        responseTimeoutMs: 20_000,
      });
      actions.push({ action: "close-pi-session", cycle, ok: true });
      const closedAt = performance.now();
      await bridge.wait(options.closeSettleMs);
      samples.push(
        await sample(bridge, `cycle-${cycle}-closed`, {
          cycle,
          phase: "closed",
          settleMs: performance.now() - closedAt,
        }),
      );

      for (const delayMs of options.postCloseMs) {
        await bridge.wait(delayMs);
        samples.push(
          await sample(bridge, `cycle-${cycle}-settled-${delayMs}ms`, {
            cycle,
            phase: "settled",
            settleMs: performance.now() - closedAt,
          }),
        );
      }
    }

    const classification = {
      primary: classifyMemoryTrend(samples, { ...options, requireStableHelperCounts: true }),
      webContent: classifyMemoryTrend(samples, {
        ...options,
        metric: "webContentFootprintKb",
        requireStableHelperCounts: true,
      }),
      app: classifyMemoryTrend(samples, { ...options, metric: "appFootprintKb" }),
    };
    const report = {
      schemaVersion: "pivan.session-lifecycle-memory.v3",
      ok: true,
      generatedAt: new Date().toISOString(),
      bridgePort: options.port,
      options: {
        cycles: options.cycles,
        settleMs: options.settleMs,
        openSettleMs: options.openSettleMs,
        promptSettleMs: options.promptSettleMs,
        closeSettleMs: options.closeSettleMs,
        postCloseMs: options.postCloseMs,
        maxDurationMs: options.maxDurationMs,
        growthThresholdKb: options.growthThresholdKb,
        perCycleGrowthKb: options.perCycleGrowthKb,
        promptLength: options.prompt.length,
        promptPolicy:
          "Prompt text is not stored; custom prompts may invoke providers/tools. Slash-command status is descriptive, not a safety guarantee.",
      },
      actions,
      samples,
      classification,
      policyBoundary: {
        stablePlateauAccepted:
          "A stable WebKit/WebContent plateau is not classified as a leak by itself.",
        intrusiveProfiling:
          "No root footprint, Instruments, MallocStackLogging, or production relaunch is performed by this helper.",
        outputRedaction:
          "No raw state, DOM, prompt, tool result, transcript, session IDs or activity text; build/process identities remain private.",
      },
    };
    finish(report);
    return report;
  } catch (error) {
    finish({
      schemaVersion: "pivan.session-lifecycle-memory.v3",
      ok: false,
      actions,
      samples,
      error: error instanceof Error ? error.message : "profiling failed",
      cleanup: "No automatic session close/retry; reconcile target state before continuing.",
    });
    throw error;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { samples, classification } = await runProfile(options);
  console.log(formatSampleTable(samples));
  console.log(
    `\nclassification(primary): ${classification.primary.classification} — ${classification.primary.reason}`,
  );
  console.log(
    `classification(webContent): ${classification.webContent.classification} — ${classification.webContent.reason}`,
  );
  console.log(`session lifecycle memory profile wrote ${options.out}`);
}

const invokedPath = process.argv[1] ?? "";
if (invokedPath && fileURLToPath(import.meta.url) === resolve(invokedPath)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
