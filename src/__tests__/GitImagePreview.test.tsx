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

const imageView = (value: GitPreview) => <GitImagePreview preview={value} path="/a.png" />;

describe("GitImagePreview", () => {
  it("keeps image identity and matches provenance and error wording", () => {
    const wording = [/saved working tree/, /could not decode/, /Deleted image — HEAD/];
    const [workingTree, decodeError, deleted] = wording;
    const { rerender } = render(imageView(preview));
    const image = screen.getByRole("img", { name: workingTree });
    expect(image).toHaveAttribute("src", "data:image/png;base64,YWJj");
    rerender(imageView({ ...preview }));
    expect(screen.getByRole("img")).toBe(image);
    fireEvent.error(image);
    expect(screen.getByRole("alert")).toHaveTextContent(decodeError);
    rerender(imageView({ ...preview, data: "new", source: "head" }));
    expect(screen.getByRole("img", { name: deleted })).toBeVisible();
  });

  it.each(["unsupported", "too-large", "missing", "unreadable", "invalid"] as const)(
    "renders %s without image/text rows",
    (reason) => {
      const fallback = { kind: "fallback", reason, message: reason } as const;
      render(imageView(fallback));
      expect(screen.getByRole("note")).toHaveTextContent(fallback.message);
      expect(screen.queryByRole("img")).toBeNull();
    },
  );

  it("renders Cockpit inline image while refreshing without text diff navigation", () => {
    const { container } = render(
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
    expect(container.querySelector(".empty-state")).toBeNull();
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  });
});
