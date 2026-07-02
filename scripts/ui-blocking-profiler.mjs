#!/usr/bin/env node
import http from "node:http";

const command = process.argv[2] ?? "summary";
const port = Number(
  process.env.REPOHUB_CAPTURE_BRIDGE_PORT ??
    process.env.REPOHUB_PROD_BRIDGE_PORT ??
    process.env.REPOHUB_DEV_BRIDGE_PORT ??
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
    `Usage: node scripts/ui-blocking-profiler.mjs <enable|summary|disable|reset> [--limit=N] [--no-reset]\n\nUses the local RepoHub bridge on 127.0.0.1:${port}. Production capture-only bridge accepts these ui-profiler-* diagnostics without enabling full smoke control.`,
  );
}

if (!commandMap.has(command)) {
  usage();
  process.exit(2);
}

function requestJson(payload) {
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/command",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("end", () => {
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch (error) {
            reject(
              new Error(`invalid JSON response (${res.statusCode}): ${text || error.message}`),
            );
            return;
          }
          if ((res.statusCode ?? 500) >= 400 || parsed.ok === false) {
            reject(new Error(JSON.stringify(parsed, null, 2)));
            return;
          }
          resolve(parsed);
        });
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function printTable(title, rows) {
  console.log(`\n${title}`);
  console.log("sourceKind\tsourceLabel\tcount\ttotalMs\tmaxMs\tp95Ms");
  for (const row of rows) {
    console.log(
      `${row.sourceKind}\t${row.sourceLabel}\t${row.count}\t${row.totalDurationMs}\t${row.maxDurationMs}\t${row.p95DurationMs}`,
    );
  }
}

const response = await requestJson(commandMap.get(command));
const profiler = response.result?.profiler;
if (!profiler) {
  console.log(JSON.stringify(response, null, 2));
  process.exit(0);
}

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
    },
    null,
    2,
  ),
);
printTable("Top by total blocking time", profiler.topByTotalDuration ?? []);
printTable("Top by frequency", profiler.topByFrequency ?? []);
