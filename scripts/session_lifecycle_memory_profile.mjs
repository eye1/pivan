#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_POST_CLOSE_MS = [30_000, 120_000];
const DEFAULT_THRESHOLD_KB = 50 * 1024;
const DEFAULT_PER_CYCLE_KB = 10 * 1024;

function parseNumber(value, name) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`invalid ${name}: ${value}`);
  return parsed;
}

function parseInteger(value, name) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) throw new Error(`invalid ${name}: ${value}`);
  return parsed;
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
    port: Number(process.env.PIVAN_DEV_BRIDGE_PORT || process.env.PIVAN_SMOKE_BRIDGE_PORT || 17654),
    out: "tmp/session-lifecycle-memory-profile.json",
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
        `Usage: node scripts/session_lifecycle_memory_profile.mjs [options]\n\nRepeatedly opens a Pi session, sends a local/safe prompt, closes the active session,\nwaits for configured settle windows, and writes memory/DOM/session diagnostics.\n\nOptions:\n  --port <port>                 Bridge port (default env bridge port or 17654)\n  --out <path>                  JSON output path\n  --cycles <n>                  Session lifecycle cycles (default 3)\n  --settle-ms <ms>              Baseline settle before first sample (default 1000)\n  --open-settle-ms <ms>         Wait after opening a session (default 2000)\n  --prompt-settle-ms <ms>       Wait after sending prompt (default 2000)\n  --close-settle-ms <ms>        Wait after closing active session (default 2000)\n  --post-close-ms <a,b,c>       Extra settle samples after close (default 30000,120000)\n  --prompt <text>               Prompt sent each cycle; use local /name by default\n  --growth-threshold-kb <kb>    Net-growth threshold for classification\n  --per-cycle-growth-kb <kb>    Per-cycle monotonic-growth threshold`,
      );
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!Number.isFinite(options.port) || options.port <= 0) throw new Error("invalid --port");
  if (!Number.isInteger(options.cycles) || options.cycles < 1)
    throw new Error("--cycles must be >= 1");
  for (const [name, value] of [
    ["settle-ms", options.settleMs],
    ["open-settle-ms", options.openSettleMs],
    ["prompt-settle-ms", options.promptSettleMs],
    ["close-settle-ms", options.closeSettleMs],
  ]) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} must be non-negative`);
  }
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

function bucketSummary(bucket) {
  return {
    count: bucket?.count ?? 0,
  };
}

function footprintBucketSummary(bucket) {
  return {
    count: bucket?.count ?? 0,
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
      defunctDirectPiChildren: memory.defunctDirectPiChildren ?? 0,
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
      totalElements: dom.totalElements ?? 0,
      hiddenElements: dom.hiddenElements ?? 0,
      piSessions: dom.piSessions ?? { total: 0, visible: 0, hidden: 0 },
      cockpitActiveTab: dom.cockpit?.activeTab ?? null,
      tabPanels: dom.tabPanels ?? 0,
      editorSurfaces: Array.isArray(dom.editorSurfaces) ? dom.editorSurfaces.length : 0,
    },
    lifecycle: {
      piRpcSessionCount: lifecycle.piRpcSessionCount ?? 0,
      connectedPiRpcSessions: lifecycle.connectedPiRpcSessions ?? 0,
      runningPiRpcSessions: lifecycle.runningPiRpcSessions ?? 0,
      activeQuestionCount: lifecycle.activeQuestionCount ?? 0,
      sessionsWithErrors: lifecycle.sessionsWithErrors ?? 0,
      registeredCockpitSessionCount: lifecycle.registeredCockpitSessionCount ?? 0,
      displayedPiTabCount: lifecycle.displayedPiTabCount ?? 0,
      harnessSessionActivityCount: lifecycle.harnessSessionActivityCount ?? 0,
      cockpitSessionRecordCount: lifecycle.cockpitSessionRecordCount ?? 0,
      diffRecordCount: lifecycle.diffRecordCount ?? 0,
      diffSessionIndexCount: lifecycle.diffSessionIndexCount ?? 0,
      activityLogEntryCount: lifecycle.activityLogEntryCount ?? 0,
      activityLogEstimatedChars: lifecycle.activityLogEstimatedChars ?? 0,
      activityLogTypeCounts: lifecycle.activityLogTypeCounts ?? [],
      statusCounts: lifecycle.statusCounts ?? [],
    },
  };
}

async function sample(baseUrl, label, extra = {}) {
  const [state, memory, dom, about] = await Promise.all([
    command(baseUrl, { type: "get-state", responseTimeoutMs: 20_000 }),
    command(baseUrl, { type: "get-memory", responseTimeoutMs: 20_000 }),
    command(baseUrl, { type: "get-dom-stats", responseTimeoutMs: 20_000 }),
    command(baseUrl, { type: "get-about-info", responseTimeoutMs: 20_000 }),
  ]);
  return summarizeSample({
    label,
    capturedAt: new Date().toISOString(),
    state,
    memory: memory.memory ?? memory,
    dom: dom.dom ?? dom,
    about: about.about ?? about,
    ...extra,
  });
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

function closedLifecycleReleased(sample) {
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
  ].every((value) => (value ?? 0) === 0);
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
  if (identities.size !== 1 || identities.has(null) || identities.has(undefined)) {
    return {
      classification: "contaminated-helper-set",
      metric,
      reason: "App identity changed or is unavailable.",
      points: points.length,
    };
  }
  if (new Set(points.map((sample) => sample.memory.sampleId)).size !== points.length) {
    return {
      classification: "insufficient-data",
      metric,
      reason: "Cached footprint replays are not independent samples.",
      points: points.length,
    };
  }
  if (options.requireStableHelperCounts) {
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
    sample.memory.footprint?.status === "available"
      ? fmtMb(sample.memory.footprint.totalKb)
      : "n/a",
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const baseUrl = `http://127.0.0.1:${options.port}`;
  const actions = [];
  const samples = [];
  const health = await fetch(`${baseUrl}/health`).then((response) => response.json());
  actions.push({ action: "health", ok: true, bridgePort: options.port, health });

  await command(baseUrl, { type: "open-cockpit", responseTimeoutMs: 10_000 });
  await sleep(options.settleMs);
  samples.push(await sample(baseUrl, "baseline", { phase: "baseline" }));

  for (let cycle = 1; cycle <= options.cycles; cycle += 1) {
    const open = await command(baseUrl, { type: "open-pi-session", responseTimeoutMs: 20_000 });
    actions.push({
      action: "open-pi-session",
      cycle,
      ok: true,
      returnedSession: Boolean(open.sessionId),
    });
    await sleep(options.openSettleMs);
    samples.push(await sample(baseUrl, `cycle-${cycle}-opened`, { cycle, phase: "opened" }));

    const prompt = `${options.prompt} ${cycle}`.trim();
    await command(baseUrl, { type: "send-pi-input", text: prompt, responseTimeoutMs: 20_000 });
    actions.push({
      action: "send-pi-input",
      cycle,
      ok: true,
      textLength: prompt.length,
      localSlashCommand: prompt.startsWith("/"),
    });
    await sleep(options.promptSettleMs);
    samples.push(await sample(baseUrl, `cycle-${cycle}-prompted`, { cycle, phase: "prompted" }));

    await command(baseUrl, { type: "close-pi-session", responseTimeoutMs: 20_000 });
    actions.push({ action: "close-pi-session", cycle, ok: true });
    await sleep(options.closeSettleMs);
    samples.push(
      await sample(baseUrl, `cycle-${cycle}-closed`, {
        cycle,
        phase: "closed",
        settleMs: options.closeSettleMs,
      }),
    );

    for (const delayMs of options.postCloseMs) {
      await sleep(delayMs);
      samples.push(
        await sample(baseUrl, `cycle-${cycle}-settled-${delayMs}ms`, {
          cycle,
          phase: "settled",
          settleMs: delayMs,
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
    schemaVersion: "pivan.session-lifecycle-memory.v2",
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
      growthThresholdKb: options.growthThresholdKb,
      perCycleGrowthKb: options.perCycleGrowthKb,
      promptLength: options.prompt.length,
      promptPolicy:
        "Prompt text is not stored in the report; only text lengths and local slash-command status are recorded.",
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
        "No raw prompt, tool result, session transcript, or activity text is written; activity output is represented by counts and estimated character sizes only.",
    },
  };
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`);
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
