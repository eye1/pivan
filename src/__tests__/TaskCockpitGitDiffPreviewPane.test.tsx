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
  it("asks the operator to pick a changed file when the task view has no selection", () => {
    render(
      <TaskCockpitGitDiffPreviewPane
        selectedFile={null}
        originalContent={null}
        modifiedContent={null}
        diffNotice={null}
        isLoadingDiff={false}
      />,
    );

    expect(screen.getByText("Pick a changed file")).toBeTruthy();
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  });

  it("shows a loading state while the selected git diff is being prepared", () => {
    render(
      <TaskCockpitGitDiffPreviewPane
        selectedFile={selectedFile}
        originalContent={null}
        modifiedContent={null}
        diffNotice={null}
        isLoadingDiff
      />,
    );

    expect(screen.getByText("Loading diff")).toBeTruthy();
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

  it("shows an unavailable state when diff loading reports an error without content", () => {
    render(
      <TaskCockpitGitDiffPreviewPane
        selectedFile={selectedFile}
        originalContent={null}
        modifiedContent={null}
        diffNotice="load diff for src/App.tsx failed"
        isLoadingDiff={false}
      />,
    );

    expect(screen.getByText("Diff not loaded")).toBeTruthy();
    expect(screen.getAllByText(/load diff for src\/App\.tsx failed/).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  });
});
