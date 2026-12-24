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
    expect(snapshot.repositoryRecords[0].observation).toMatchObject({
      stateLabel: "Working tree clean",
      tone: "clean",
      syncLabel: "No upstream configured",
    });
  });

  it.each(["main", "E0007-T0145", null])(
    "never substitutes contradictory actual branch %s",
    (branch) => {
      const {
        repositoryRecords: [record],
      } = buildKanbanBranchPrSnapshot(metadata, [gitStatus({ branch, files: [] })]);
      expect(record.observation).toMatchObject({
        stateLabel: "Task worktree unavailable",
        rootLabel: null,
        tone: "unknown",
      });
      expect(record.featureBranch).toBe(repository.featureBranch);
      expect(record.pullRequests[0].href).toBe(repository.pullRequests[0].url);
    },
  );

  it.each(["not-repohub-gui", "owner/repohub-gui"])(
    "does not substitute an unconfirmed repository identity %s",
    (name) => {
      const configured = makeKanbanMetadata({ repositories: [{ ...repository, name }] });
      const {
        repositoryRecords: [record],
      } = buildKanbanBranchPrSnapshot(configured, [gitStatus()]);
      expect(record.observation).toMatchObject({ tone: "unknown", rootLabel: null });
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

    expect(snapshot.repositoryRecords[0].observation.rootLabel).toBe(
      `${worktree.displayName} · ${worktree.rootKindLabel}`,
    );
  });

  it("presents a clickable PR and the observed upstream comparison", () => {
    const {
      repositoryRecords: [record],
    } = buildKanbanBranchPrSnapshot(metadata, [gitStatus({ aheadBy: 2, behindBy: 1 })]);
    expect(record.pullRequests[0]).toMatchObject({
      href: repository.pullRequests[0].url,
      numberLabel: "#5",
      correlationLabel: "#5",
      stateLabel: "clean",
      ciLabel: "green",
    });
    expect(record.observation).toMatchObject({
      stateLabel: "1 dirty file",
      tone: "dirty",
      syncLabel: "ahead 2 · behind 1",
    });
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
    });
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
  it("gives each allocation a stable distinct identity and attributes its PRs", () => {
    const snapshot = buildKanbanBranchPrSnapshot(makeKanbanMetadata({ repositories: [a, b] }), []);
    const keys = snapshot.repositoryRecords.map((record) => record.key);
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
    expect(reordered.repositoryRecords.map((record) => record.key)).toEqual([...keys].reverse());
    const single = buildKanbanBranchPrSnapshot(makeKanbanMetadata({ repositories: [a] }), []);
    expect(single.repositoryRecords[0].allocationLabel).toBe("pivan");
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
        { phase },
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
      { phase: "failed", retainObserved: true },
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
    const ambiguous = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [allocation("pivan", null)] }),
      [root("pivan", "main", 0), root("pivan", "task/a", 0)],
    );
    expect(ambiguous.repositoryRecords[0].observation).toMatchObject({
      tone: "unknown",
      rootLabel: null,
    });
    expect(
      buildKanbanBranchPrSnapshot(makeKanbanMetadata({ repositories: [] }), []).repositoryRecords,
    ).toEqual([]);
  });
});
