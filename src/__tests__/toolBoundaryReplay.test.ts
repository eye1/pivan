// @vitest-environment node
import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  replayManifest,
  replayBlockedCalls,
  type ReplayManifest,
} from "../piExtensions/toolBoundaryReplay";
import { pinShellParserClock } from "./factories/shellParserClock";

beforeEach(pinShellParserClock);

const parserRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../node_modules");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const message = (id: string, name: string, args: unknown) =>
  JSON.stringify({
    type: "message",
    message: { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] },
  });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "pivan-replay-"));
  roots.push(root);
  const manifest: ReplayManifest = {
    sourceRoot: root,
    sources: [
      { file: "one.jsonl", partition: "sample" },
      { file: "two.jsonl", partition: "holdout" },
    ],
    baselineVersion: "fixture-baseline",
    proposedVersion: "fixture-proposed",
  };
  return { root, manifest };
}
it("streams physical calls, retains missing context, exclusions and partitions without leaking secrets", async () => {
  const f = fixture();
  const secret = "SYNTHETIC_TOKEN_never_publish_123";
  const source = [
    JSON.stringify({ type: "session", cwd: "/recorded/workspace" }),
    message("a", "bash", { command: `printf '%s' '${secret}'` }),
    message("a", "bash", { command: "pwd" }),
    message("b", "bash", { command: "pwd > unknown" }),
    message("c", "read", { path: "/historical/never-probed" }),
    message("d", "other", { secret }),
    message("e", "bash", "bad arguments"),
    "not json",
    "{",
  ].join("\n");
  writeFileSync(join(f.root, "one.jsonl"), source);
  writeFileSync(join(f.root, "two.jsonl"), message("a", "bash", { command: "pwd -P" }) + "\n");
  const correlations: Record<string, string | number | boolean>[] = [];
  const report = await replayManifest(f.manifest, parserRoot, (record) =>
    correlations.push(record),
  );
  expect(correlations.find((record) => record.kind === "call")).toMatchObject({
    sourceIndex: 0,
    physicalLine: 2,
    callId: "a",
  });
  expect(correlations.filter((record) => record.kind === "source-read-prefix")).toHaveLength(2);
  expect(JSON.stringify(correlations)).not.toContain(secret);
  expect(report.calls).toBe(4);
  expect(report.partitions.sample.calls).toBe(3);
  expect(report.partitions.holdout.calls).toBe(1);
  expect(report.matrix).toEqual({ "unreplayable:unknown": 4 });
  expect(report.headerCwdPresent).toBe(1);
  expect(report.exclusions).toMatchObject({
    "duplicate-call": 1,
    "malformed-line": 1,
    "truncated-final-line": 1,
    "tool-outside-scope": 1,
    "malformed-arguments": 1,
  });
  expect(Object.values(report.families).reduce((sum, family) => sum + family.calls, 0)).toBe(4);
  expect(JSON.stringify(report)).not.toContain(secret);
  expect(JSON.stringify(report)).not.toContain("/historical");
  expect(readFileSync(join(f.root, "one.jsonl"), "utf8")).toBe(source);
});
it("labels explicit legacy reconstruction and does not use it to invent new permission", async () => {
  const f = fixture();
  f.manifest.baselineRoots = { workspaceRoot: "/recorded/workspace" };
  f.manifest.baselineContextProvenance = "declared-reconstruction-not-contemporaneous";
  writeFileSync(join(f.root, "one.jsonl"), message("a", "bash", { command: "ls /" }) + "\n");
  writeFileSync(
    join(f.root, "two.jsonl"),
    message("b", "bash", { command: "ls /recorded/workspace" }) + "\n",
  );
  const report = await replayManifest(f.manifest, parserRoot);
  expect(report.matrix).toEqual({ "block:unknown": 1, "allow:unknown": 1 });
  expect(report.baselineContext).toBe("declared-reconstruction-not-contemporaneous");
});
it("matches native call aliases, freezes declared prefixes and sanitizes unknown executable families", async () => {
  const f = fixture();
  const first =
    JSON.stringify({
      type: "message",
      message: {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "compat",
            tool_name: "bash",
            input: { command: "SYNTHETIC_TOKEN_never_report_this_executable" },
          },
        ],
      },
    }) + "\n";
  writeFileSync(
    join(f.root, "one.jsonl"),
    first + message("excluded-by-prefix", "bash", { command: "pwd" }) + "\n",
  );
  f.manifest.sources[0].byteLimit = Buffer.byteLength(first);
  writeFileSync(
    join(f.root, "two.jsonl"),
    JSON.stringify({
      type: "message",
      message: {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            tool_use_id: "compat2",
            toolName: "read",
            input: { path: "/never-probed" },
          },
        ],
      },
    }) + "\n",
  );
  const report = await replayManifest(f.manifest, parserRoot);
  expect(report.calls).toBe(2);
  expect(report.families.other.calls).toBe(1);
  expect(JSON.stringify(report)).not.toContain("SYNTHETIC_TOKEN");
});

it("caps calls and lines, refuses duplicate/escaping manifests, and never follows source links", async () => {
  const f = fixture();
  writeFileSync(
    join(f.root, "one.jsonl"),
    "x".repeat(600000) +
      "\n" +
      message("a", "bash", { command: "pwd" }) +
      "\n" +
      message("b", "bash", { command: "pwd" }) +
      "\n",
  );
  symlinkSync(join(f.root, "one.jsonl"), join(f.root, "two.jsonl"));
  const report = await replayManifest({ ...f.manifest, maxCalls: 1 }, parserRoot);
  expect(report.calls).toBe(1);
  expect(report.exclusions["oversize-line"]).toBe(1);
  await expect(
    replayManifest(
      { ...f.manifest, sources: [{ file: "../escape.jsonl", partition: "sample" }] },
      parserRoot,
    ),
  ).rejects.toThrow();
  await expect(
    replayManifest(
      { ...f.manifest, sources: [f.manifest.sources[0], f.manifest.sources[0]] },
      parserRoot,
    ),
  ).rejects.toThrow();
  const linked = await replayManifest(
    { ...f.manifest, sources: [f.manifest.sources[1]] },
    parserRoot,
  );
  expect(linked.exclusions["source-unreadable"]).toBe(1);
});
it("replays a frozen blocked-result index with category counts, latency and no command bodies", async () => {
  const f = fixture();
  const result = (id: string, timestamp: string) =>
    JSON.stringify({
      timestamp,
      message: {
        role: "toolResult",
        toolCallId: id,
        content: [
          { text: "Blocked by Pivan tool boundary: privacy root (Application Support). Retry" },
        ],
      },
    });
  const secret = "SYNTHETIC_TOKEN_never_publish_456";
  writeFileSync(
    join(f.root, "one.jsonl"),
    [
      message("a", "bash", {
        command: `cat '/Users/synthetic/Library/Application Support/com.pivan.app/harness-skills/g/task/SKILL.md' # ${secret}`,
      }),
      result("a", "one"),
      message("b", "bash", { command: "cat ~/Documents/x" }),
      result("b", "two"),
      message("c", "bash", { command: "find / -name x" }),
      result("c", "two"),
    ].join("\n"),
  );
  const index = ["one", "two", "two"].map((timestamp) => ({
    session: "one.jsonl",
    timestamp,
    tool: "bash",
  }));
  const context = {
    sourceRoot: f.root,
    cwd: "/work",
    roots: { home: "/Users/synthetic" },
    baselineVersion: "old",
    proposedVersion: "new",
  };
  const report = await replayBlockedCalls(index, context, parserRoot);
  expect(report.matched).toBe(3);
  expect(report.categories.A).toEqual({ allow: 1 });
  expect(report.remainingBlocks).toEqual([
    { index: 1, category: "D", reasonCode: "protected-location", label: "home/Documents" },
    { index: 2, category: "D", reasonCode: "broad-scan", label: "/" },
  ]);
  expect(report.latencyMs.first).toBeGreaterThan(0);
  expect(JSON.stringify(report)).not.toContain(secret);
  expect(JSON.stringify(report)).not.toContain("/Users/synthetic");
  await expect(
    replayBlockedCalls([{ ...index[0], session: "../escape.jsonl" }], context, parserRoot),
  ).rejects.toThrow();
  symlinkSync(join(f.root, "one.jsonl"), join(f.root, "linked.jsonl"));
  await expect(
    replayBlockedCalls([{ ...index[0], session: "linked.jsonl" }], context, parserRoot),
  ).rejects.toThrow();
});
