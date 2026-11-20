import { describe, expect, it } from "vitest";
import {
  classifyCockpitAiToolName,
  DEFAULT_COCKPIT_AI_TOOL_GROUPS,
} from "../shared/cockpitAiToolGroups";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import { projectAiInspection } from "../features/cockpit/domain/aiInspection";
import { formatAiActivityRecordedTime } from "../features/cockpit/ui/aiActivityTime";
import type { PiRpcActivityEntry } from "../shared/piActivity";

describe("classifyCockpitAiToolName", () => {
  it.each([
    ["read", "read"],
    ["Read", "read"],
    [" READ ", "read"],
    ["write", "write"],
    ["Edit", "write"],
    ["bash", "other"],
    ["Bash", "other"],
    ["grep", "other"],
    ["custom_tool", "other"],
    ["tool", "other"],
    ["", "other"],
    [undefined, "other"],
    ["read_file", "other"],
  ] as const)("maps %j to %s", (name, group) => {
    expect(classifyCockpitAiToolName(name)).toBe(group);
  });
});

const log: PiRpcActivityEntry[] = [
  { type: "text", traceId: "a", delta: "answer", ts: 1 },
  { type: "tool-use", id: "r", name: "read", input: { path: "/a" }, ts: 2 },
  { type: "tool-result", toolUseId: "r", toolName: "read", content: "x", isError: false, ts: 3 },
  { type: "tool-use", id: "w", name: "write", input: { path: "/b" }, ts: 4 },
  { type: "tool-use", id: "e", name: "edit", input: { path: "/c" }, ts: 5 },
  { type: "tool-use", id: "b", name: "bash", input: { command: "cat /a" }, ts: 6 },
  { type: "tool-call-streaming", id: "s", name: "", partialArgs: "{", ts: 7 },
  {
    type: "compact",
    originalType: "tool-result",
    id: "tool-result:c",
    toolUseId: "c",
    toolName: "Read",
    title: "Result: Read",
    detail: "",
    ts: 8,
  },
];

function project(
  tool: Partial<typeof DEFAULT_COCKPIT_AI_TOOL_GROUPS>,
  categories = { assistant: true, thinking: false, operator: false },
  selection: { sessionId: string; sessionPath: string | null; itemId: string } | null = null,
) {
  const browser = deriveAiActivityBrowser(log);
  return projectAiInspection({
    browser,
    activityLog: log,
    sessionId: "s",
    sessionPath: null,
    selection,
    enabledCategories: categories,
    enabledToolGroups: { read: true, write: true, other: true, ...tool },
    isRunning: false,
  });
}

describe("projectAiInspection tool groups", () => {
  const ids = (p: ReturnType<typeof project>) => p.browsableAiMessages.map((item) => item.id);

  it("keeps every tool type off by default", () => {
    expect(DEFAULT_COCKPIT_AI_TOOL_GROUPS).toEqual({ read: false, write: false, other: false });
  });

  it("includes every aggregated call when all types are on and keeps captured counts unfiltered", () => {
    const all = project({});
    expect(ids(all)).toEqual([
      "tool:c",
      "tool:s",
      "tool:b",
      "tool:e",
      "tool:w",
      "tool:r",
      "assistant:a",
    ]);
    const writeOnly = project({ read: false, other: false });
    expect(ids(writeOnly)).toEqual(["tool:e", "tool:w", "assistant:a"]);
    expect(writeOnly.aiMessageCounts.tool).toBe(6);
    expect(deriveAiActivityBrowser(log).toolGroupCounts).toEqual({ read: 2, write: 2, other: 2 });
  });

  it("classifies each aggregated call once, including compact and nameless streaming calls", () => {
    expect(ids(project({ write: false, other: false }))).toEqual([
      "tool:c",
      "tool:r",
      "assistant:a",
    ]);
    expect(ids(project({ read: false, write: false }))).toEqual([
      "tool:s",
      "tool:b",
      "assistant:a",
    ]);
  });

  it("shows only enabled message categories when no tool type is on", () => {
    const none = { read: false, write: false, other: false };
    expect(ids(project(none))).toEqual(["assistant:a"]);
    expect(ids(project(none, { assistant: false, thinking: false, operator: false }))).toEqual([]);
  });

  it("recomputes position and navigation within the filtered list and rejects excluded pins", () => {
    const pin = { sessionId: "s", sessionPath: null, itemId: "tool:w" };
    const writeOnly = project({ read: false, other: false }, undefined, pin);
    expect(writeOnly.selectedAiMessagePosition).toBe(2);
    expect(writeOnly.hasNewerAiMessage).toBe(true);
    expect(writeOnly.hasOlderAiMessage).toBe(true);
    const excluded = project({ write: false }, undefined, pin);
    expect(excluded.selectedAiMessage).toBeNull();
  });
});

describe("formatAiActivityRecordedTime", () => {
  it("formats the recorded instant in the requested timezone with a machine-readable instant", () => {
    const ts = Date.UTC(2026, 10, 20, 23, 30, 5);
    const utc = formatAiActivityRecordedTime(ts, "en-US", "UTC");
    const tokyo = formatAiActivityRecordedTime(ts, "en-US", "Asia/Tokyo");
    expect(utc?.label).toContain("Nov 20, 2026");
    expect(tokyo?.label).toContain("Nov 21, 2026");
    expect(utc?.iso).toBe("2026-11-20T23:30:05.000Z");
  });

  it("treats epoch zero as valid and malformed values as unavailable", () => {
    expect(formatAiActivityRecordedTime(0, "en-US", "UTC")?.iso).toBe("1970-01-01T00:00:00.000Z");
    for (const bad of [NaN, Infinity, -Infinity, 8.64e15 + 1]) {
      expect(formatAiActivityRecordedTime(bad)).toBeNull();
    }
  });
});
