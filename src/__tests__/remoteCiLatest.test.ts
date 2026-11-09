import { describe, expect, it } from "vitest";
import { branchHealth } from "../features/monitoring/domain/branchHealth";
import type { BranchHealthSnapshot } from "../shared/monitoring";
import { branchSnapshot, describeIndicator, protectedBranch } from "./factories/branchHealth";

function latestSnapshot() {
  const anchor = protectedBranch({
    current: false,
    state: "unavailable",
    revision: null,
    failures: {},
    outcomes: {},
    history: [],
  });
  const snapshot = branchSnapshot([anchor]);
  const raw = snapshot.raw as BranchHealthSnapshot;
  const repo = raw.repositories[0];
  repo.providerId = 1;
  for (const [workflow, event, name, revision] of [
    [1, "push", "Renamed CI", "a".repeat(40)],
    [2, "schedule", "Nightly", "b".repeat(40)],
  ] as const) {
    const context = { workflowId: workflow, event, ref: "main", pr: null };
    const scope = `workflow:${workflow}`;
    repo.contexts[JSON.stringify([workflow, event, "main", null])] = protectedBranch({
      current: true,
      context,
      state: "passed",
      revision,
      failures: {},
      history: [],
      outcomes: {
        [scope]: {
          scope,
          revision,
          state: "passed",
          name,
          path: `.github/workflows/${workflow}.yml`,
          runId: workflow * 10,
          attempt: 1,
          url: `https://github.com/example/source/actions/runs/${workflow * 10}`,
        },
      },
    });
  }
  raw.summary.activeRepositories = 1;
  raw.summary.branches = 2;
  return snapshot;
}

describe("latest workflow/ref projection", () => {
  it("admits mixed workflow revisions without weakening each row's revision proof", () => {
    const snapshot = latestSnapshot();
    expect(branchHealth(snapshot)).not.toBeNull();
    const view = describeIndicator({ snapshot, inFlight: false, lastError: null });
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0].runLinks).toHaveLength(2);
    expect(view.tooltip).toContain("Renamed CI — Passed");
    expect(view.tooltip).not.toMatch(/schedule|push|historical/);
    const raw = snapshot.raw as BranchHealthSnapshot;
    Object.values(repoOf(raw).contexts)[0].outcomes!["workflow:1"].revision = "c".repeat(40);
    expect(branchHealth(snapshot)).toBeNull();
  });

  it("rejects duplicate workflow/ref winners across triggers even with matching totals", () => {
    const snapshot = latestSnapshot();
    const raw = snapshot.raw as BranchHealthSnapshot;
    const repo = repoOf(raw);
    const duplicate = structuredClone(Object.values(repo.contexts)[0]);
    duplicate.context!.event = "workflow_dispatch";
    repo.contexts[JSON.stringify([1, "workflow_dispatch", "main", null])] = duplicate;
    raw.summary.branches++;
    expect(branchHealth(snapshot)).toBeNull();
  });

  it("preserves provider-proven alias receipt URLs without admitting a foreign owner", () => {
    const snapshot = latestSnapshot();
    const raw = snapshot.raw as BranchHealthSnapshot;
    const repo = repoOf(raw);
    repo.aliases = ["example/old"];
    Object.values(repo.contexts)[0].outcomes!["workflow:1"].url =
      "https://github.com/example/old/actions/runs/10";
    expect(branchHealth(snapshot)).not.toBeNull();
    expect(describeIndicator({ snapshot, inFlight: false, lastError: null }).tooltip).toContain(
      "https://github.com/example/old/actions/runs/10",
    );
    repo.aliases = [];
    expect(branchHealth(snapshot)).toBeNull();
  });

  it("does not count an empty protection anchor as unavailable or passed", () => {
    const snapshot = latestSnapshot();
    const raw = snapshot.raw as BranchHealthSnapshot;
    repoOf(raw).contexts = {};
    raw.summary.activeRepositories = 0;
    raw.summary.branches = 0;
    expect(branchHealth(snapshot)).not.toBeNull();
    expect(describeIndicator({ snapshot, inFlight: false, lastError: null }).rows).toEqual([]);
  });
});

function repoOf(raw: BranchHealthSnapshot) {
  return raw.repositories[0];
}
