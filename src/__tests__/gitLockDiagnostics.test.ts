import { describe, expect, it } from "vitest";
import { createTestStore } from "./factories";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { gitSlice } from "../features/git/state/gitSlice";
import { selectHarnessDivergenceIndicator } from "../features/git/state/gitSelectors";
import {
  advanceNativeGitSyncFailure,
  gitFailureFacts,
} from "../features/git/domain/nativeGitSyncFailurePolicy";
import type { GitIndexLockObservation, GitRepoStatus } from "../shared/git";

const root = "/ws";
const lock = "Unable to create '/ws/.git/index.lock': File exists";
const reference = { store: "/ws/.pivan-state-log/git-operations", operationId: "a".repeat(32) };
function setup() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded({ root, epics: [], repos: [] }));
  const episode = advanceNativeGitSyncFailure({ source: "pi-turn-done" }, null, lock).episode;
  const decision = advanceNativeGitSyncFailure(
    { source: "pi-turn-done" },
    episode,
    `${lock}\n[Pivan Git operation references: ${JSON.stringify([reference])}]`,
  );
  if (decision.outcome !== "diagnostic") throw new Error("fixture must reach existing threshold");
  store.dispatch(gitSlice.actions.gitSyncDiagnosticSet({ ...decision.diagnostic, updatedAt: 100 }));
  store.dispatch(gitSlice.actions.gitSyncPathsMarked(["/ws/README.md"]));
  return store;
}
function observation(overrides: Partial<GitIndexLockObservation> = {}): GitIndexLockObservation {
  return {
    observationId: "b".repeat(32),
    startedAt: 110,
    observedAt: 120,
    checkout: root,
    indexPath: "/ws/.git/index",
    lockPath: "/ws/.git/index.lock",
    presence: "absent",
    physical: null,
    confidence: "unknown",
    holderReason: "holder-inspection-unavailable",
    reason: null,
    operations: [],
    lookupReason: null,
    ...overrides,
  };
}
function receive(store: ReturnType<typeof setup>, value: GitIndexLockObservation, sequence = 1) {
  store.dispatch(
    gitSlice.actions.nativeBackgroundReceived({
      workspaceRoot: root,
      generation: 1,
      revision: 1,
      sequence,
      enabled: false,
      running: false,
      lastAttemptAt: null,
      refreshOpportunity: 0,
      outcome: null,
      lockObservation: value,
    }),
  );
}
function tooltip(store: ReturnType<typeof setup>) {
  const view = selectHarnessDivergenceIndicator(store.getState());
  if (!view.visible) throw new Error("history should remain inspectable");
  return view;
}

describe("index-lock historical/current diagnostic contract", () => {
  it("fresh absence supersedes contention without success, pending-path clearing or UI intent", () => {
    const store = setup();
    const before = store.getState();
    receive(store, observation());
    expect(tooltip(store).label).toBe("Git history");
    expect(tooltip(store).tooltip).toContain("Lock observed absent");
    expect(tooltip(store).tooltip).toContain("absence does not mean sync succeeded");
    expect(tooltip(store).tooltip).toContain(reference.operationId);
    expect(tooltip(store).tooltip).toContain("unavailable/expired");
    expect(store.getState().git.currentGitSyncDiagnostic).toBe(before.git.currentGitSyncDiagnostic);
    expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
    expect(store.getState().tabs).toBe(before.tabs);
    expect(store.getState().selection).toBe(before.selection);
    expect(store.getState().harness).toBe(before.harness);
  });

  it.each([{ startedAt: 99 }, { checkout: "/other" }, { indexPath: "/ws/alternate" }])(
    "cannot reconcile a stale/foreign checkout or index: %o",
    (overrides) => {
      const store = setup();
      receive(store, observation(overrides));
      expect(tooltip(store).label).toBe("Git sync");
      expect(tooltip(store).tooltip).toContain("Current lock and holder unknown");
      expect(tooltip(store).tooltip).not.toContain("Lock observed absent");
    },
  );

  it("does not resurrect old absence after newer contention, and never upgrades candidates to holders", () => {
    const store = setup();
    receive(
      store,
      observation({
        presence: "present",
        confidence: "candidate",
        operations: [{ ...reference, relation: "candidate" }],
      }),
      3,
    );
    receive(store, observation(), 2);
    expect(tooltip(store).label).toBe("Git sync");
    expect(tooltip(store).tooltip).toContain("Lock observed present");
    expect(tooltip(store).tooltip).toContain("Holder unknown");
    expect(tooltip(store).tooltip).toContain("candidate " + reference.operationId);
    expect(tooltip(store).tooltip).not.toContain("is holding");
  });

  it("absence does not suppress a newer unrelated diagnostic or independent ahead history", () => {
    const store = setup();
    const status: GitRepoStatus = {
      repoRoot: root,
      displayName: "workspace",
      rootKind: "harness-control",
      rootKindLabel: "Harness",
      repoName: null,
      worktreeName: null,
      branch: "main",
      upstream: "origin/main",
      aheadBy: 1,
      behindBy: 0,
      files: [],
    };
    store.dispatch(gitSlice.actions.allReposGitStatusRefreshed([status]));
    receive(store, observation());
    expect(tooltip(store).status).toBe("ahead");
    expect(tooltip(store).persistenceKey).toBeNull(); // A diagnostic never waits, even with count styling.
    expect(tooltip(store).label).toBe("Git ↑1");
    expect(tooltip(store).tooltip).toContain("1 commit ahead");
    store.dispatch(
      gitSlice.actions.gitSyncDiagnosticSet({
        source: "harness-cleanup",
        severity: "error",
        message: "Retained content is ahead; refusing automatic publication",
        retryable: false,
        updatedAt: 130,
      }),
    );
    receive(store, observation({ startedAt: 140, observedAt: 150 }), 4);
    expect(tooltip(store).status).toBe("diagnostic-error");
    expect(tooltip(store).tooltip).toContain("Retained content is ahead");
    expect(tooltip(store).tooltip).not.toContain("Lock observed");
  });

  it("root replacement invalidates observation/history and preserves non-navigation facts", () => {
    const store = setup();
    receive(store, observation());
    store.dispatch(workspaceLoaded({ root: "/new", epics: [], repos: [] }));
    expect(store.getState().git.nativeBackground).toBeNull();
    expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
    expect(selectHarnessDivergenceIndicator(store.getState())).toEqual({ visible: false });
  });

  it("parses bounded references without copying canonical payload or accepting malformed sidebands", () => {
    const raw = `${lock}\n[Pivan Git operation references: ${JSON.stringify([reference])}]`;
    expect(gitFailureFacts(raw)).toEqual({ message: lock, operationReferences: [reference] });
    for (const value of [
      "not-json",
      JSON.stringify([{ ...reference, operationId: "bad" }]),
      JSON.stringify(Array.from({ length: 9 }, () => reference)),
    ]) {
      const malformed = `${lock}\n[Pivan Git operation references: ${value}]`;
      expect(gitFailureFacts(malformed)).toEqual({ message: malformed });
    }
  });
});
