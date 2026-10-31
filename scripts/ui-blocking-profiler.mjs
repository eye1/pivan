#!/usr/bin/env node
import { createProfilingBridge } from "./profiling_bridge.mjs";

const command = process.argv[2] ?? "summary";
const port = Number(
  process.env.PIVAN_CAPTURE_BRIDGE_PORT ??
    process.env.PIVAN_PROD_BRIDGE_PORT ??
    process.env.PIVAN_DEV_BRIDGE_PORT ??
    17654,
);
const limitArg = process.argv.find((arg) => arg.startsWith("--limit="));
const limit = limitArg ? Number(limitArg.slice("--limit=".length)) : undefined;

const commandMap = new Map([
  ["enable", { type: "ui-profiler-enable", reset: !process.argv.includes("--no-reset"), limit }],
  ["start", { type: "ui-profiler-enable", reset: !process.argv.includes("--no-reset"), limit }],
  ["disable", { type: "ui-profiler-disable", limit }],
  ["stop", { type: "ui-profiler-disable", limit }],
  ["reset", { type: "ui-profiler-reset", limit }],
  ["summary", { type: "ui-profiler-summary", limit }],
]);

function usage() {
  console.error(
    `Usage: node scripts/ui-blocking-profiler.mjs <enable|summary|disable|reset> [--limit=N] [--no-reset]\n\nUses the local Pivan bridge on 127.0.0.1:${port}. Production capture-only bridge accepts these ui-profiler-* diagnostics without enabling full smoke control.`,
  );
}

if (command === "--help" || command === "-h") {
  usage();
  process.exit(0);
}
if (!commandMap.has(command)) {
  usage();
  process.exit(2);
}

const bridge = createProfilingBridge({ port });

function printTable(title, rows) {
  console.log(`\n${title}`);
  console.log("sourceKind\tsourceLabel\tcount\ttotalMs\tmaxMs\tp95Ms");
  for (const row of rows) {
    console.log(
      `${row.sourceKind}\t${row.sourceLabel}\t${row.count}\t${row.totalDurationMs}\t${row.maxDurationMs}\t${row.p95DurationMs}`,
    );
  }
}

function printRecentEvents(rows) {
  console.log("\nRecent chronological events");
  console.log("at\tsourceKind\tsourceLabel\tdurationMs\tmetadata");
  for (const row of rows) {
    console.log(
      `${row.at}\t${row.sourceKind}\t${row.sourceLabel}\t${row.durationMs}\t${JSON.stringify(row.metadata ?? {})}`,
    );
  }
}

const response = await bridge.command(commandMap.get(command));
const profiler = response.profiler;
if (!profiler) throw new Error("profiler response schema unavailable");

console.log(
  JSON.stringify(
    {
      enabled: profiler.enabled,
      startedAt: profiler.startedAt,
      updatedAt: profiler.updatedAt,
      bucketCount: profiler.bucketCount,
      droppedBucketCount: profiler.droppedBucketCount,
      totalEventCount: profiler.totalEventCount,
      totalDurationMs: profiler.totalDurationMs,
      recentEventLimit: profiler.recentEventLimit,
      recentEventMinDurationMs: profiler.recentEventMinDurationMs,
      recentEventCount: profiler.recentEvents?.length ?? 0,
    },
    null,
    2,
  ),
);
printTable("Top by total blocking time", profiler.topByTotalDuration ?? []);
printTable("Top by frequency", profiler.topByFrequency ?? []);
printRecentEvents(profiler.recentEvents ?? []);
