import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { GitImagePreview } from "../features/git/ui/GitImagePreview";
import { TaskCockpitGitDiffPreviewPane } from "../features/cockpit/ui/TaskCockpitGitDiffPreviewPane";
import type { GitPreview } from "../types/gitPreview";

const preview: GitPreview = {
  kind: "image",
  source: "working-tree",
  mime: "image/png",
  data: "YWJj",
};

describe("GitImagePreview", () => {
  it("labels current/deleted content, keeps unchanged images mounted and handles decode failures", () => {
    const { rerender } = render(<GitImagePreview preview={preview} path="/a.png" />);
    const image = screen.getByRole("img");
    expect(image.getAttribute("src")).toBe("data:image/png;base64,YWJj");
    expect(image.getAttribute("alt")).toContain("saved working tree");
    rerender(<GitImagePreview preview={{ ...preview }} path="/a.png" />);
    expect(screen.getByRole("img")).toBe(image);
    fireEvent.error(image);
    expect(screen.getByRole("alert").textContent).toContain("could not decode");
    rerender(
      <GitImagePreview preview={{ ...preview, data: "new", source: "head" }} path="/a.png" />,
    );
    expect(screen.getByRole("img").getAttribute("alt")).toContain("Deleted image — HEAD");
  });

  it.each(["unsupported", "too-large", "missing", "unreadable", "invalid"] as const)(
    "renders %s without image/text rows",
    (reason) => {
      render(
        <GitImagePreview
          preview={{ kind: "fallback", reason, message: `${reason} image` }}
          path="/a.png"
        />,
      );
      expect(screen.getByRole("note").textContent).toBe(`${reason} image`);
      expect(screen.queryByRole("img")).toBeNull();
    },
  );

  it("renders Cockpit inline image while refreshing without text diff navigation", () => {
    render(
      <TaskCockpitGitDiffPreviewPane
        selectedFile={{ path: "/a.png", repoRelativePath: "a.png", status: "M" }}
        originalContent=""
        modifiedContent=""
        preview={preview}
        diffNotice={null}
        isLoadingDiff
      />,
    );
    expect(screen.getByRole("img")).toBeTruthy();
    expect(screen.queryByText("Loading diff")).toBeNull();
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  });
});
