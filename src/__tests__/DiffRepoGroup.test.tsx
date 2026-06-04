import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DiffRepoGroup } from "../components/DiffRepoGroup";
import type { GitRepoStatus } from "../types";

vi.mock("../hooks/useCommitAndPushAction", () => ({
  useCommitAndPushAction: (onCommitAndPush: () => Promise<string>) => ({
    isCommittingAll: false,
    commitNotice: null,
    handleCommitAndPushAll: onCommitAndPush,
  }),
}));

const repoStatus: GitRepoStatus = {
  repoRoot: "/ws/repos/ai-mvps",
  displayName: "ai-mvps",
  rootKind: "canonical-clone",
  rootKindLabel: "Canonical clone",
  repoName: "ai-mvps",
  worktreeName: null,
  branch: "main",
  upstream: "origin/main",
  aheadBy: 1,
  behindBy: 0,
  files: [
    {
      path: "/ws/repos/ai-mvps/README.md",
      repoRelativePath: "ai-mvps/README.md",
      status: "M",
    },
    {
      path: "/ws/repos/ai-mvps/new.txt",
      repoRelativePath: "ai-mvps/new.txt",
      status: "??",
    },
  ],
};

describe("DiffRepoGroup", () => {
  it("renders collapsed when controlled as collapsed and notifies on toggle click", () => {
    const onToggleExpanded = vi.fn();
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={repoStatus}
        selectedDiffPath={null}
        isExpanded={false}
        showCommitAction={false}
        onToggleExpanded={onToggleExpanded}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.queryByText("Changed")).toBeNull();
    fireEvent.click(screen.getByTitle("Expand ai-mvps"));
    expect(onToggleExpanded).toHaveBeenCalledTimes(1);
  });

  it("renders expanded content when controlled as expanded", () => {
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={repoStatus}
        selectedDiffPath="/ws/repos/ai-mvps/README.md"
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.getByText("Changed")).toBeDefined();
    expect(screen.getByText("README.md")).toBeDefined();
    expect(screen.getByText("new.txt")).toBeDefined();
    expect(screen.getByText("Canonical clone")).toBeDefined();
    expect(screen.getByText("tracks origin/main ↑1")).toBeDefined();
  });

  it("hides commit action when repo is CLI-managed", () => {
    render(
      <DiffRepoGroup
        label="ai-mvps"
        repoStatus={repoStatus}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.queryByText("Commit & Push")).toBeNull();
    expect(screen.queryByText("⬆")).toBeNull();
  });

  it("renders feature worktree classification", () => {
    render(
      <DiffRepoGroup
        label="repohub-gui / t152"
        repoStatus={{
          ...repoStatus,
          repoRoot: "/ws/repos/_worktrees/repohub-gui/t152",
          displayName: "repohub-gui / t152",
          rootKind: "feature-worktree",
          rootKindLabel: "Feature worktree",
          repoName: "repohub-gui",
          worktreeName: "t152",
        }}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={false}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.getByText("Feature worktree")).toBeDefined();
    expect(screen.queryByText("⬆")).toBeNull();
  });

  it("shows commit action when repo allows it", () => {
    render(
      <DiffRepoGroup
        label="km-repo-tasks (harness)"
        repoStatus={{ ...repoStatus, repoRoot: "/ws" }}
        selectedDiffPath={null}
        isExpanded={true}
        showCommitAction={true}
        onToggleExpanded={vi.fn()}
        onOpenDiff={vi.fn()}
        onCommitAndPush={vi.fn().mockResolvedValue("ok")}
      />,
    );

    expect(screen.getByText("⬆")).toBeDefined();
  });
});
