import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TaskCockpitGitDiffPreviewPane } from "../features/cockpit/ui/TaskCockpitGitDiffPreviewPane";
import type { GitChangedFile } from "../shared/git";

const selectedFile: GitChangedFile = {
  path: "/worktrees/pivan/e0005/src/App.tsx",
  repoRelativePath: "src/App.tsx",
  status: "M",
};

describe("TaskCockpitGitDiffPreviewPane", () => {
  it.each([
    {
      state: "not selected",
      file: null,
      loading: false,
      notice: null,
      title: "Pick a changed file",
    },
    { state: "pending", file: selectedFile, loading: true, notice: null, title: "Loading diff" },
    {
      state: "failed",
      file: selectedFile,
      loading: false,
      notice: "load diff for src/App.tsx failed",
      title: "Diff not loaded",
    },
  ])("uses distinct diff wording when $state", ({ file, loading, notice, title }) => {
    render(
      <TaskCockpitGitDiffPreviewPane
        selectedFile={file}
        originalContent={null}
        modifiedContent={null}
        diffNotice={notice}
        isLoadingDiff={loading}
      />,
    );
    expect(screen.getByText(title)).toBeVisible();
    if (notice) expect(screen.getAllByText(notice).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  });

  it("renders loaded git diff content with new-file/deleted-file notices", () => {
    render(
      <TaskCockpitGitDiffPreviewPane
        selectedFile={{ ...selectedFile, status: "??" }}
        originalContent=""
        modifiedContent={'export const answer = "yes";\n'}
        diffNotice="New file — no HEAD version yet."
        isLoadingDiff={false}
      />,
    );

    expect(screen.getByText("App.tsx")).toBeTruthy();
    expect(screen.getByRole("note").textContent).toContain("New file");
    const viewer = screen.getByTestId("cockpit-git-read-only-diff-viewer");
    expect(viewer).toHaveClass("read-only-diff-viewer--git-wrap");
    expect(viewer.textContent).toContain("export const answer");
  });
});
