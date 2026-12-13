import { describe, expect, it } from "vitest";
import { isTerminalPiRpcResponseFailure } from "../features/session-events/application/response";
import {
  contextReadFreshness,
  isForeignUsageIdentity,
  livenessSnapshot,
  matchesUsageIdentity,
  usageIdentity,
} from "../features/session-events/domain/responseValidity";
import type { PiRpcResponsePayload } from "../types/piRpc";

it.each([
  ["failed prompt before a run", "prompt", false, false, true],
  ["prompt acceptance", "prompt", true, false, false],
  ["failed prompt during accepted work", "prompt", false, true, false],
  ["failed resume while running", "resume", false, true, false],
  ["failed catalog query at idle", "get_available_models", false, false, false],
] as const)("uses settlement authority for %s", (_name, command, success, runActive, terminal) => {
  expect(
    isTerminalPiRpcResponseFailure({ sessionId: "sid", command, success, data: null }, runActive),
  ).toBe(terminal);
});

const inactive = { isStreaming: false, isCompacting: false, pendingMessageCount: 0 };
const saved = { id: "A", path: "/saved" };

describe("quiet liveness snapshots", () => {
  it.each([
    ["explicit inactivity", inactive, "inactive"],
    ["streaming", { ...inactive, isStreaming: true }, "active"],
    ["compacting", { ...inactive, isCompacting: true }, "active"],
    ["queued work", { ...inactive, pendingMessageCount: 1 }, "active"],
    ["null", null, "unknown"],
    ["empty record", {}, "unknown"],
    ["array", [], "unknown"],
    ["partial inactivity", { isStreaming: false }, "unknown"],
    ["negative count", { ...inactive, pendingMessageCount: -1 }, "unknown"],
    ["fractional count", { ...inactive, pendingMessageCount: 0.5 }, "unknown"],
    ["nonfinite count", { ...inactive, pendingMessageCount: NaN }, "unknown"],
    ["unsafe count", { ...inactive, pendingMessageCount: Number.MAX_SAFE_INTEGER + 1 }, "unknown"],
    ["string boolean", { ...inactive, isCompacting: "false" }, "unknown"],
  ] as const)("classifies %s", (_name, data, expected) => {
    expect(livenessSnapshot(data)).toBe(expected);
  });
});

describe("saved usage identity", () => {
  it.each([
    ["matched", saved, saved, false, true],
    ["foreign ID at the same path", { ...saved, id: "B" }, saved, true, false],
    ["foreign path with the same ID", { ...saved, path: "/other" }, saved, true, false],
    ["missing path", { ...saved, path: null }, saved, false, false],
    ["missing ID", { ...saved, id: null }, saved, false, false],
    ["ephemeral match", { id: "A", path: null }, { id: "A", path: null }, false, true],
    ["path-only match", { id: null, path: "/saved" }, { id: null, path: "/saved" }, false, true],
    ["no confirmed identity", saved, { id: null, path: null }, false, false],
  ] as const)("distinguishes %s", (_name, received, expected, foreign, matches) => {
    expect(isForeignUsageIdentity(received, expected)).toBe(foreign);
    expect(matchesUsageIdentity(received, expected)).toBe(matches);
  });

  it("keeps literal nonblank identifiers and never invents missing identity", () => {
    expect(usageIdentity({ sessionId: " A ", sessionFile: "/saved" })).toEqual({
      id: " A ",
      path: "/saved",
    });
    expect(usageIdentity({ sessionId: "  ", sessionFile: 3 })).toEqual({ id: null, path: null });
    expect(usageIdentity(undefined)).toEqual({ id: null, path: null });
  });
});

describe("post-compaction read fence", () => {
  const reads = Object.freeze({ after: 10, latest: 14, latestState: 12 });
  const stats: PiRpcResponsePayload = {
    sessionId: "sid",
    command: "get_session_stats",
    responseId: "context-usage-15",
    success: true,
    data: { sessionId: "A", sessionFile: "/saved", contextUsage: { percent: 17 } },
  };
  const state: PiRpcResponsePayload = {
    ...stats,
    command: "get_state",
    data: { tokensUsed: 17, contextWindow: 100 },
  };
  const stale = { sample: false, identity: false };

  it.each([
    ["missing request ID", { ...stats, responseId: undefined }],
    ["quiet probe ID", { ...state, responseId: "probe-1" }],
    ["pre-boundary", { ...stats, responseId: "context-usage-9" }],
    ["boundary itself", { ...state, responseId: "context-usage-10" }],
    ["unsafe sequence", { ...stats, responseId: "context-usage-9007199254740992" }],
    ["duplicate state", { ...state, responseId: "context-usage-12" }],
    ["reordered state", { ...state, responseId: "context-usage-11" }],
    ["foreign stats", { ...stats, data: { sessionId: "B", sessionFile: "/saved" } }],
  ] as const)("rejects %s without moving either cut", (_name, payload) => {
    expect(contextReadFreshness(payload, reads, saved)).toEqual(stale);
  });

  it.each([
    ["fresh stats", stats, { sample: true, identity: true, latest: 15 }],
    ["fresh state", state, { sample: true, identity: true, latest: 15, latestState: 15 }],
    [
      "state older than sample but newer than identity",
      { ...state, responseId: "context-usage-13" },
      { sample: false, identity: true, latestState: 13 },
    ],
    [
      "duplicate sample",
      { ...stats, responseId: "context-usage-14" },
      { sample: false, identity: true },
    ],
    [
      "failed state",
      { ...state, success: false },
      { sample: true, identity: true, latestState: 15 },
    ],
    ["failed stats", { ...stats, success: false }, { sample: true, identity: true }],
    [
      "missing state sample",
      { ...state, data: null },
      { sample: true, identity: true, latestState: 15 },
    ],
    [
      "zero stats",
      { ...stats, data: { contextUsage: { percent: 0 } } },
      { sample: true, identity: true, latest: 15 },
    ],
  ] as const)("advances only the applicable cut for %s", (_name, payload, expected) => {
    expect(contextReadFreshness(payload, reads, saved)).toEqual(expected);
  });

  it.each([null, undefined, -1, "17", NaN])("does not consume a sample for %s", (percent) => {
    expect(
      contextReadFreshness({ ...stats, data: { contextUsage: { percent } } }, reads, saved),
    ).toEqual({ sample: true, identity: true });
  });

  it("restricts neither ordinary reads before compaction nor unrelated commands", () => {
    expect(
      contextReadFreshness({ ...stats, responseId: undefined }, { ...reads, after: null }),
    ).toEqual({ sample: true, identity: true });
    expect(contextReadFreshness({ ...state, command: "compact" }, reads)).toEqual({
      sample: true,
      identity: true,
    });
  });
});
