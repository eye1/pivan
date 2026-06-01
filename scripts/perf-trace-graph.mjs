#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] ?? process.cwd();
const logDir = path.join(root, ".repohub-gui-state-log");
const maxGapMs = Number(process.argv[3] ?? 2000);

function latestLogFile() {
  if (!fs.existsSync(logDir)) return null;
  return fs
    .readdirSync(logDir)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => path.join(logDir, name))
    .sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs)
    .at(-1);
}

function parseTs(value) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

const file = latestLogFile();
if (!file) {
  console.error(`No logs under ${logDir}`);
  process.exit(1);
}

const events = fs
  .readFileSync(file, "utf8")
  .split(/\n+/)
  .filter(Boolean)
  .map((line) => {
    try {
      const obj = JSON.parse(line);
      return { ...obj, ms: parseTs(obj.ts) };
    } catch {
      return null;
    }
  })
  .filter((obj) => obj?.type && obj.ms !== null)
  .sort((a, b) => a.ms - b.ms);

const counts = new Map();
const slow = [];
const edges = new Map();
let prev = null;

for (const event of events) {
  counts.set(event.type, (counts.get(event.type) ?? 0) + 1);
  const duration = event.payload?.durationMs ?? event.payload?.reducerDurationMs ?? event.payload?.driftMs;
  if (typeof duration === "number" && duration >= 50) {
    slow.push({ type: event.type, duration, payload: event.payload });
  }
  if (prev && event.ms - prev.ms <= maxGapMs && prev.type !== event.type) {
    const key = `${prev.type}-->${event.type}`;
    edges.set(key, (edges.get(key) ?? 0) + 1);
  }
  prev = event;
}

console.log(`# ${file}`);
console.log("\nTop event types:");
[...counts.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 20)
  .forEach(([type, count]) => console.log(`${String(count).padStart(5)}  ${type}`));

console.log("\nSlow perf events (>=50ms):");
slow
  .sort((a, b) => b.duration - a.duration)
  .slice(0, 30)
  .forEach((event) => console.log(`${String(event.duration).padStart(5)}ms  ${event.type}  ${JSON.stringify(event.payload)}`));

console.log("\nMermaid event chain (consecutive events within " + maxGapMs + "ms):");
console.log("```mermaid");
console.log("graph TD");
[...edges.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 40)
  .forEach(([key, count]) => {
    const [from, to] = key.split("-->");
    const safeFrom = from.replace(/[^a-zA-Z0-9_]/g, "_");
    const safeTo = to.replace(/[^a-zA-Z0-9_]/g, "_");
    console.log(`  ${safeFrom}["${from}"] -->|${count}| ${safeTo}["${to}"]`);
  });
console.log("```");
