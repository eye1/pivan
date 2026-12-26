import { expect, it } from "vitest";
import {
  matchesCockpitLaunchOrigin,
  widgetAnalysisDisabledReason,
  type CockpitLaunchFacts,
} from "../features/cockpit/domain/cockpitLaunchOrigins";
import {
  eligibleDebugHydration,
  isDebugHydrationCurrent,
} from "../features/cockpit/domain/debugHydrationRules";
import type { PiRpcActivityEntry } from "../shared/piActivity";

const path = "/source.jsonl";
const taskPath = "/ws/epics/E0005-pivan/T2266-source";
const origin = {
  workspaceRoot: "/ws",
  sourceSessionId: "source",
  cockpitId: 1,
  rawSessionPath: path,
  taskPath,
  registered: true,
  hasRpcSession: true,
} satisfies CockpitLaunchFacts;

it.each<[string, Partial<CockpitLaunchFacts>]>([
  ["workspace", { workspaceRoot: "/other" }],
  ["live cockpit", { cockpitId: 2 }],
  ["RPC mapping", { sourceSessionId: "other" }],
  ["registration", { registered: false }],
  ["RPC session", { hasRpcSession: false }],
  ["task", { taskPath: "/different" }],
  ["raw path", { rawSessionPath: "/other.jsonl" }],
])("rejects a stale launch origin after the %s changes", (_, changes) => {
  expect(matchesCockpitLaunchOrigin(origin, origin)).toBe(true);
  expect(matchesCockpitLaunchOrigin(origin, { ...origin, ...changes })).toBe(false);
});

it("reports disabled action reasons in order, and allows a registered taskless widget", () => {
  expect(widgetAnalysisDisabledReason(false, { ...origin, registered: false })).toBe(
    "Load a workspace before opening an analysis session.",
  );
  expect(widgetAnalysisDisabledReason(true, { ...origin, hasRpcSession: false })).toBe(
    "Select an available source session.",
  );
  expect(widgetAnalysisDisabledReason(true, { ...origin, taskPath: null })).toBeNull();
});

const compact: Extract<PiRpcActivityEntry, { type: "compact" }> = {
  type: "compact",
  id: "old-result",
  originalType: "tool-result",
  title: "Result",
  ts: 1,
};
const session = {
  activeSessionPath: path,
  activityLog: [compact],
  activityGeneration: 3,
  connectionGeneration: 4,
  contextGeneration: 5,
};
const target = { scope: "scope", sessionId: "source", sessionPath: path };

it("only claims eligible selected originals in the live scope, sharing an in-flight lease once", () => {
  const facts = {
    ...target,
    session,
    activeScope: "scope",
    liveSessionId: "source",
    hasLease: false,
    compactId: compact.id,
    compactIds: [compact.id],
  };
  expect(eligibleDebugHydration(facts)?.compact).toBe(compact);
  const ineligible: [string, Partial<Parameters<typeof eligibleDebugHydration>[0]>][] = [
    ["scope cleaned up", { activeScope: null }],
    ["entry not selected", { compactIds: [] }],
    ["other session live", { liveSessionId: "other" }],
    ["session removed", { session: undefined }],
    ["path changed", { sessionPath: "/old.jsonl" }],
    ["entry cleared", { session: { ...session, activityLog: [] } }],
    [
      "no durable path or reference",
      { session: { ...session, activeSessionPath: null }, sessionPath: null },
    ],
  ];
  for (const [label, change] of ineligible)
    expect(eligibleDebugHydration({ ...facts, ...change }), label).toBeNull();
  const withEntry = (entry: typeof compact) => ({
    ...facts,
    session: { ...session, activityLog: [entry] },
  });
  expect(eligibleDebugHydration(withEntry({ ...compact, originalType: "status" }))).toBeNull();
  expect(
    eligibleDebugHydration(
      withEntry({ ...compact, hydrateRef: { sessionPath: "/foreign.jsonl" } }),
    ),
  ).toBeNull();
  const loading = withEntry({ ...compact, hydrateStatus: "loading" });
  expect(eligibleDebugHydration(loading)).not.toBeNull();
  expect(eligibleDebugHydration({ ...loading, hasLease: true })).toBeNull();
});

it("rejects publication when the Debug original no longer owns the current request", () => {
  const selection = { id: compact.id };
  const request = {
    ...target,
    selection,
    requestId: "consumer",
    activityGeneration: 3,
    connectionGeneration: 4,
    contextGeneration: 5,
  };
  const loading = {
    ...compact,
    hydrateRequestId: request.requestId,
    hydrateStatus: "loading" as const,
  };
  const current = { ...target, selection, ownsLease: true, session, compact: loading };
  expect(isDebugHydrationCurrent(request, current)).toBe(true);
  const stale: [string, Partial<Parameters<typeof isDebugHydrationCurrent>[1]>][] = [
    ["scope closed", { scope: null }],
    ["lease replaced", { ownsLease: false }],
    ["live session changed", { sessionId: "other" }],
    ["selection changed", { selection: { ...selection } }],
    ["session removed", { session: undefined }],
    ["path changed", { session: { ...session, activeSessionPath: "/other.jsonl" } }],
    ["history reloaded", { session: { ...session, activityGeneration: 6 } }],
    ["connection reset", { session: { ...session, connectionGeneration: 6 } }],
    ["context reset", { session: { ...session, contextGeneration: 6 } }],
    ["activity cleared", { compact: undefined }],
    ["request replaced", { compact: { ...loading, hydrateRequestId: "other" } }],
    ["request already settled", { compact: { ...loading, hydrateStatus: "loaded" } }],
  ];
  for (const [label, change] of stale)
    expect(isDebugHydrationCurrent(request, { ...current, ...change }), label).toBe(false);
});
