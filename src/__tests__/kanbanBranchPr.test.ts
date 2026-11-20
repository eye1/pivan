import { describe, expect, it } from "vitest";
import { buildKanbanBranchPrSnapshot } from "../features/kanban/model/kanbanBranchPr";
import type { GitRepoStatus } from "../shared/git";
import { makeKanbanMetadata } from "./factories/index";

function gitStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/ws/repos/_worktrees/repohub-gui/e0007-t0145",
    displayName: "repohub-gui / e0007-t0145",
    rootKind: "feature-worktree",
    rootKindLabel: "Feature worktree",
    repoName: "repohub-gui",
    worktreeName: "e0007-t0145",
    branch: "e0007-t0145",
    upstream: "origin/e0007-t0145",
    aheadBy: 1,
    behindBy: 0,
    files: [{ path: "/ws/file.ts", repoRelativePath: "file.ts", status: "M" }],
    ...overrides,
  };
}

const repository = {
  name: "repohub-gui",
  baseBranch: "main",
  featureBranch: "e0007-t0145",
  deployTarget: null,
  pullRequests: [
    {
      number: 5,
      url: "https://github.com/example-org/repohub-gui/pull/5",
      state: "clean",
      ci: "green",
      taskLink: "epics/E0007/T0145-branch-pr/checklist.md",
    },
  ],
};

describe("kanban branch/PR snapshots", () => {
  const metadata = makeKanbanMetadata({ repositories: [repository] });

  it("confirms observed clean roots without inventing upstream evidence", () => {
    const snapshot = buildKanbanBranchPrSnapshot(metadata, [
      gitStatus({ files: [], upstream: null }),
    ]);
    expect(snapshot.dirtyStateLabel).toBe("Working tree clean");
    expect(snapshot.dirtyFileCount).toBe(0);
    expect(snapshot.aheadBehindLabel).toBe("No upstream configured");
  });

  it.each(["main", "E0007-T0145", null])(
    "never substitutes contradictory actual branch %s",
    (branch) => {
      const snapshot = buildKanbanBranchPrSnapshot(metadata, [gitStatus({ branch, files: [] })]);
      expect(snapshot.dirtyStateLabel).toBe("Task worktree unavailable");
      expect(snapshot.matchedRootLabel).toBeNull();
      expect(snapshot.featureBranch).toBe(repository.featureBranch);
      expect(snapshot.prHref).toBe(repository.pullRequests[0].url);
    },
  );

  it("rejects ambiguous roots and similarly named repositories", () => {
    expect(
      buildKanbanBranchPrSnapshot(metadata, [gitStatus(), gitStatus({ repoRoot: "/other" })])
        .dirtyStateLabel,
    ).toContain("Ambiguous");
    expect(
      buildKanbanBranchPrSnapshot(metadata, [gitStatus({ repoName: "not-repohub-gui" })])
        .matchedRootLabel,
    ).toBeNull();
  });

  it("does not strip owner identity or aggregate multi-repo cleanliness", () => {
    const qualified = makeKanbanMetadata({
      repositories: [{ ...repository, name: "owner/repohub-gui" }],
    });
    expect(buildKanbanBranchPrSnapshot(qualified, [gitStatus()]).dirtyStateLabel).toBe(
      "Repository identity unconfirmed",
    );
    const multi = makeKanbanMetadata({
      repositories: [repository, { ...repository, name: "other" }],
    });
    expect(buildKanbanBranchPrSnapshot(multi, [gitStatus({ files: [] })]).dirtyTone).toBe(
      "unknown",
    );
    expect(buildKanbanBranchPrSnapshot(multi, [gitStatus()]).repositoryRecords).toHaveLength(2);
  });

  it("labels unambiguous no-feature matches as repository context only", () => {
    const noFeature = makeKanbanMetadata({
      repositories: [{ ...repository, featureBranch: null }],
    });
    expect(buildKanbanBranchPrSnapshot(noFeature, [gitStatus()]).targetConfidenceLabel).toContain(
      "Repository context only",
    );
    expect(
      buildKanbanBranchPrSnapshot(noFeature, [gitStatus(), gitStatus({ branch: "main" })])
        .dirtyTone,
    ).toBe("unknown");
    expect(buildKanbanBranchPrSnapshot(null, []).dirtyStateLabel).toBe(
      "Repository metadata unavailable",
    );
  });

  it.each(["unknown", "loading", "failed"] as const)(
    "does not infer clean or absent roots from %s scans",
    (phase) => {
      const snapshot = buildKanbanBranchPrSnapshot(metadata, [gitStatus({ files: [] })], {
        phase,
        error: "Permission denied",
      });
      expect(snapshot.dirtyTone).toBe("unknown");
      expect(snapshot.matchedRootLabel).toBeNull();
      expect(snapshot.dirtyStateLabel).not.toBe("Task worktree unavailable");
      if (phase === "failed") expect(snapshot.targetConfidenceLabel).toContain("Permission denied");
    },
  );
  it("prefers the matching feature worktree over the canonical clone", () => {
    const canonical = gitStatus({
      repoRoot: "/ws/repos/repohub-gui",
      displayName: "repohub-gui",
      rootKind: "canonical-clone",
      rootKindLabel: "Canonical clone",
      worktreeName: null,
      branch: "main",
      upstream: "origin/main",
    });
    const worktree = gitStatus();

    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [repository] }),
      [canonical, worktree],
    );

    expect(snapshot.matchedRootLabel).toBe(worktree.displayName);
    expect(snapshot.branchLabel).toBe(worktree.branch);
  });

  it("summarizes typed PR metadata and keeps a single PR link clickable", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [repository] }),
      [
        gitStatus({
          aheadBy: 2,
          behindBy: 1,
          files: [
            { path: "/ws/a.ts", repoRelativePath: "a.ts", status: "M" },
            { path: "/ws/b.ts", repoRelativePath: "b.ts", status: "??" },
          ],
        }),
      ],
    );

    expect(snapshot.repoLabel).toBe("repohub-gui");
    expect(snapshot.prHref).toBe("https://github.com/example-org/repohub-gui/pull/5");
    expect(snapshot.prNumberLabel).toBe("#5");
    expect(snapshot.prStateLabel).toBe("clean");
    expect(snapshot.prCiLabel).toBe("green");
    expect(snapshot.repositoryRecords[0].pullRequests[0]).toMatchObject({
      correlationLabel: "#5",
      stateLabel: "clean",
      ciLabel: "green",
    });
    expect(snapshot.prTaskLinkLabel).toBe("epics/E0007/T0145-branch-pr/checklist.md");
    expect(snapshot.dirtyStateLabel).toBe("2 dirty files");
    expect(snapshot.targetConfidenceLabel).toContain("Matched recorded feature branch");
  });

  it("preserves repository-to-branch-to-PR relationships for multiple records", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({
        repositories: [
          repository,
          {
            name: "pivan-workspace",
            baseBranch: "main",
            featureBranch: "task/t0145",
            deployTarget: null,
            pullRequests: [
              {
                number: 120,
                url: "https://github.com/example-org/pivan-workspace/pull/120",
                state: "open",
                ci: "pending",
                taskLink: "epics/E0007/T0145/checklist.md",
              },
              {
                number: 121,
                url: "https://github.com/example-org/pivan-workspace/pull/121",
                state: "merged",
                ci: "passed",
                taskLink: null,
              },
            ],
          },
        ],
      }),
      [],
    );

    expect(snapshot.repositoryRecords).toHaveLength(2);
    expect(snapshot.repositoryRecords[1].featureBranch).toBe("task/t0145");
    expect(snapshot.repositoryRecords[1].pullRequests.map((pr) => pr.numberLabel)).toEqual([
      "#120",
      "#121",
    ]);
    expect(snapshot.prLabel).toBe("3 PRs across 2 repos");
    expect(snapshot.prHref).toBeNull();
    expect(
      snapshot.repositoryRecords.flatMap((repo) =>
        repo.pullRequests.map((pr) => `${repo.repoLabel}:${pr.correlationLabel}`),
      ),
    ).toEqual(["repohub-gui:#5", "pivan-workspace:#120", "pivan-workspace:#121"]);
    expect(snapshot.repositoryRecords[1].pullRequests.map((pr) => pr.ciLabel)).toEqual([
      "pending",
      "passed",
    ]);
    expect(snapshot.repositoryRecords[1].pullRequests.map((pr) => pr.stateLabel)).toEqual([
      "open",
      "merged",
    ]);
  });

  it("keeps partial PR metadata separated with truthful placeholders", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({
        repositories: [
          {
            ...repository,
            pullRequests: [{ number: null, url: null, state: null, ci: null, taskLink: null }],
          },
        ],
      }),
      [],
    );

    expect(snapshot.repositoryRecords[0].pullRequests[0]).toMatchObject({
      label: "PR recorded",
      correlationLabel: "PR 1",
      stateLabel: "Not recorded",
      ciLabel: "Not recorded",
      taskLinkLabel: "—",
    });
    expect(snapshot.prStateLabel).toBe("—");
    expect(snapshot.prCiLabel).toBe("—");
  });

  it("degrades to manual metadata when no git root or PR matches", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [{ ...repository, pullRequests: [] }] }),
      [],
    );

    expect(snapshot.dirtyTone).toBe("unknown");
    expect(snapshot.dirtyStateLabel).toBe("Task worktree unavailable");
    expect(snapshot.prStateLabel).toBe("No PR recorded");
    expect(snapshot.prNumberLabel).toBe("—");
    expect(snapshot.targetConfidenceLabel).toContain("Live branch state unconfirmed");
  });
});

describe("same-repository allocations (T1793)", () => {
  const allocation = (featureBranch: string, baseBranch: string, number: number | null) => ({
    name: "pivan",
    baseBranch,
    featureBranch,
    deployTarget: null,
    pullRequests: [
      {
        number,
        url: number ? `https://example.test/pivan/pull/${number}` : null,
        state: "open",
        ci: number ? "green" : null,
        taskLink: null,
      },
    ],
  });
  const a = allocation("task/allocation-a", "main", 11);
  const b = allocation("task/allocation-b", "release", null);
  const root = (branch: string, files: number) =>
    gitStatus({
      repoRoot: `/wt/pivan/${branch.split("/").pop()}`,
      displayName: `pivan / ${branch}`,
      repoName: "pivan",
      worktreeName: branch.split("/").pop()!,
      branch,
      files: Array.from({ length: files }, (_, index) => ({
        path: `/f${index}`,
        repoRelativePath: `f${index}`,
        status: "M",
      })),
    });

  it("gives each allocation a stable distinct identity and attributes its PRs", () => {
    const snapshot = buildKanbanBranchPrSnapshot(makeKanbanMetadata({ repositories: [a, b] }), []);
    const keys = snapshot.repositoryRecords.map((record) => record.allocationKey);
    expect(new Set(keys).size).toBe(2);
    expect(
      snapshot.repositoryRecords.map((record) => [
        record.allocationLabel,
        record.baseBranch,
        record.pullRequests.map((pr) => pr.correlationLabel),
      ]),
    ).toEqual([
      ["pivan · task/allocation-a", "main", ["#11"]],
      ["pivan · task/allocation-b", "release", ["PR 1"]],
    ]);
    const reordered = buildKanbanBranchPrSnapshot(makeKanbanMetadata({ repositories: [b, a] }), []);
    expect(reordered.repositoryRecords.map((record) => record.allocationKey)).toEqual(
      [...keys].reverse(),
    );
    expect(snapshot.baseBranch).toBe(
      "pivan · task/allocation-a: main; pivan · task/allocation-b: release",
    );
    // Unique repository names keep their familiar repository-only qualification.
    const single = buildKanbanBranchPrSnapshot(makeKanbanMetadata({ repositories: [a] }), []);
    expect(single.repositoryRecords[0].allocationLabel).toBe("pivan");
  });

  it("summarizes allocations versus repositories without a first-root or all-clean claim", () => {
    const metadata = makeKanbanMetadata({ repositories: [a, b] });
    const complete = buildKanbanBranchPrSnapshot(metadata, [
      root("task/allocation-a", 0),
      root("task/allocation-b", 2),
    ]);
    expect(complete.allocationSummaryLabel).toBe("1 repository · 2 allocations · 2 of 2 observed");
    expect(complete.dirtyTone).toBe("dirty");
    expect(complete.dirtyStateLabel).toBe("2 dirty files in 1 of 2 worktrees");
    expect(complete.matchedRootLabel).toBeNull();
    expect(complete.allocationObservations.map((item) => item.stateLabel)).toEqual([
      "Working tree clean",
      "2 dirty files",
    ]);

    const clean = buildKanbanBranchPrSnapshot(metadata, [
      root("task/allocation-a", 0),
      root("task/allocation-b", 0),
    ]);
    expect(clean.dirtyTone).toBe("clean");
    expect(clean.dirtyStateLabel).toBe("All 2 worktrees clean");

    const partial = buildKanbanBranchPrSnapshot(metadata, [root("task/allocation-a", 0)]);
    expect(partial.allocationSummaryLabel).toBe("1 repository · 2 allocations · 1 of 2 observed");
    expect(partial.dirtyTone).toBe("unknown");
    expect(partial.dirtyStateLabel).not.toMatch(/clean|^0/i);
    expect(partial.allocationObservations[1].stateLabel).toBe("Task worktree unavailable");

    const failed = buildKanbanBranchPrSnapshot(
      metadata,
      [root("task/allocation-a", 0), root("task/allocation-b", 0)],
      { phase: "failed", error: "denied", retainObserved: true },
    );
    expect(failed.dirtyTone).toBe("unknown");
    expect(
      failed.allocationObservations.every((item) => item.stateLabel.startsWith("Last known")),
    ).toBe(true);
  });

  it("keeps the multiple-logical-repository summary distinct from allocations", () => {
    const multi = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [a, { ...b, name: "other" }] }),
      [root("task/allocation-a", 0)],
    );
    expect(multi.allocationSummaryLabel).toBe("2 repositories · 1 of 2 observed");
    expect(multi.dirtyTone).toBe("unknown");
    expect(multi.repositoryRecords.map((record) => record.allocationLabel)).toEqual([
      "pivan",
      "other",
    ]);
  });
});

describe("per-allocation observation records (T1822)", () => {
  const allocation = (name: string, featureBranch: string | null, base = "main") => ({
    name,
    baseBranch: base,
    featureBranch,
    deployTarget: null,
    pullRequests: [],
  });
  const root = (repoName: string, branch: string, files: number, extra = {}) =>
    gitStatus({
      repoRoot: `/wt/${repoName}/${branch}`,
      displayName: `${repoName} / ${branch}`,
      repoName,
      branch,
      files: Array.from({ length: files }, (_, i) => ({
        path: `/f${i}`,
        repoRelativePath: `f${i}`,
        status: "M",
      })),
      ...extra,
    });
  const observations = (records: ReturnType<typeof buildKanbanBranchPrSnapshot>) =>
    records.repositoryRecords.map((record): [string, string] => [
      record.allocationLabel,
      record.observation.stateLabel,
    ]);

  it("gives a single allocation the same record structure as several", () => {
    const one = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [allocation("pivan", "task/a")] }),
      [root("pivan", "task/a", 2, { upstream: "origin/task/a", aheadBy: 1, behindBy: 0 })],
    );
    expect(one.repositoryRecords).toHaveLength(1);
    expect(one.repositoryRecords[0].observation).toMatchObject({
      stateLabel: "2 dirty files",
      tone: "dirty",
      rootLabel: "pivan / task/a · Feature worktree",
      syncLabel: "ahead 1",
    });
  });

  it("attributes mixed repositories and repeated names by identity, not position", () => {
    const repositories = [
      allocation("pivan", "task/a"),
      allocation("pivan-workspace", "task/a"),
      allocation("pivan", "task/b"),
    ];
    const statuses = [root("pivan", "task/b", 3), root("pivan", "task/a", 0)];
    const snapshot = buildKanbanBranchPrSnapshot(makeKanbanMetadata({ repositories }), statuses);
    expect(observations(snapshot)).toEqual([
      ["pivan · task/a", "Working tree clean"],
      ["pivan-workspace", "Task worktree unavailable"],
      ["pivan · task/b", "3 dirty files"],
    ]);
    const reordered = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [...repositories].reverse() }),
      [...statuses].reverse(),
    );
    expect(new Map(observations(reordered))).toEqual(new Map(observations(snapshot)));
    expect(snapshot.repositoryRecords[1].observation.tone).toBe("unknown");
  });

  it("never lets a primary checkout or ambiguous roots supply a missing or contested status", () => {
    const missing = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [allocation("pivan", "task/a")] }),
      [root("pivan", "main", 0, { rootKind: "canonical-clone" })],
    );
    expect(missing.repositoryRecords[0].observation).toMatchObject({
      stateLabel: "Task worktree unavailable",
      tone: "unknown",
      rootLabel: null,
    });
    const ambiguous = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [allocation("pivan", "task/a")] }),
      [root("pivan", "task/a", 0), root("pivan", "task/a", 1, { repoRoot: "/elsewhere" })],
    );
    expect(ambiguous.repositoryRecords[0].observation.stateLabel).toContain("Ambiguous");
    expect(ambiguous.repositoryRecords[0].observation.tone).toBe("unknown");
  });

  it("keeps differing duplicates as separate records that share the matched observation", () => {
    const first = { ...allocation("pivan", "task/a"), baseBranch: "main" };
    const second = { ...first, baseBranch: "release" };
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [first, first, second] }),
      [root("pivan", "task/a", 0)],
    );
    expect(snapshot.repositoryRecords.map((record) => record.baseBranch)).toEqual([
      "main",
      "release",
    ]);
    expect(
      snapshot.repositoryRecords.every(
        (record) => record.observation.stateLabel === "Working tree clean",
      ),
    ).toBe(true);
  });

  it.each(["unknown", "loading", "failed"] as const)(
    "reports no clean or zero conclusion per record for a %s scan without an observation",
    (phase) => {
      const snapshot = buildKanbanBranchPrSnapshot(
        makeKanbanMetadata({ repositories: [allocation("pivan", "task/a")] }),
        phase === "unknown" ? null : [],
        { phase, error: "denied" },
      );
      const { observation } = snapshot.repositoryRecords[0];
      expect(observation.tone).toBe("unknown");
      expect(observation.stateLabel).not.toMatch(/clean|^0|Task worktree unavailable/i);
    },
  );

  it("marks retained observations last known after a failed refresh", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [allocation("pivan", "task/a")] }),
      [root("pivan", "task/a", 0)],
      { phase: "failed", error: "denied", retainObserved: true },
    );
    expect(snapshot.repositoryRecords[0].observation).toMatchObject({
      stateLabel: "Last known: working tree clean",
      tone: "unknown",
    });
  });

  it("qualifies repository-only matches and tolerates empty metadata", () => {
    const noFeature = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [allocation("pivan", null)] }),
      [root("pivan", "main", 0)],
    );
    expect(noFeature.repositoryRecords[0].observation.noteLabel).toContain(
      "Repository context only",
    );
    expect(
      buildKanbanBranchPrSnapshot(makeKanbanMetadata({ repositories: [] }), []).repositoryRecords,
    ).toEqual([]);
  });
});
