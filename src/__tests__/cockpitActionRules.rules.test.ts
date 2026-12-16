import { expect, it } from "vitest";
import {
  frictionProposalDisabledReason,
  matchesCockpitLaunchOrigin,
  matchFrictionProposalEntry,
  widgetAnalysisDisabledReason,
  type CockpitLaunchFacts,
  type FrictionProposalOrigin,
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
  frictionPath: `${taskPath}/friction.md`,
  hasFriction: true,
  hasSourceTask: true,
} satisfies FrictionProposalOrigin;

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
  const noFile = { ...origin, hasFriction: false };
  const noTask = { ...noFile, hasSourceTask: false };
  const noSession = { ...noTask, sourceSessionId: null };
  expect(frictionProposalDisabledReason(false, noSession)).toBe(
    "Load a workspace before opening a ticket-proposal session.",
  );
  expect(frictionProposalDisabledReason(true, noSession)).toBe(
    "Select a live AI source session before proposing a ticket.",
  );
  const taskReason = "A current source task in the selected workspace is required.";
  expect(frictionProposalDisabledReason(true, noTask)).toBe(taskReason);
  for (const taskPath of [
    "/ws/epics/E0005-pivan/notes",
    "/elsewhere/epics/E0005-pivan/T2266-source",
  ])
    expect(frictionProposalDisabledReason(true, { ...origin, taskPath })).toBe(taskReason);
  expect(frictionProposalDisabledReason(true, noFile)).toBe(
    "Load the source task's friction.md before proposing a ticket.",
  );
  expect(frictionProposalDisabledReason(true, origin)).toBeNull();
});

it("requires the same friction path, ordinal, heading and body, but accepts fresh evidence", () => {
  const selected = { sourceIndex: 0, heading: "2026-12-16 10:00 — Selected", body: "Old" };
  const content = `### ${selected.heading}\nRefreshed`;
  const fresh = { ...selected, body: "Refreshed" };
  expect(matchFrictionProposalEntry(origin, fresh, origin, content)?.body).toBe(fresh.body);
  expect(matchFrictionProposalEntry(origin, selected, origin, content)).toBeNull();
  expect(
    matchFrictionProposalEntry(origin, fresh, { ...origin, frictionPath: "/other.md" }, content),
  ).toBeNull();
  expect(
    matchFrictionProposalEntry(origin, { ...fresh, sourceIndex: 1 }, origin, content),
  ).toBeNull();
  expect(
    matchFrictionProposalEntry(
      origin,
      { ...fresh, heading: `${fresh.heading} changed` },
      origin,
      content,
    ),
  ).toBeNull();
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
