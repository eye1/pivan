import { describe, expect, it } from "vitest";
import { workspaceRelativePath } from "../utils";

describe("workspaceRelativePath", () => {
  it("returns workspace-relative paths when inside the root", () => {
    expect(workspaceRelativePath("/ws/epics/E0001/T0001/checklist.md", "/ws")).toBe(
      "epics/E0001/T0001/checklist.md",
    );
  });

  it("returns the original path at the root, outside the root, sibling prefixes, and null root", () => {
    expect(workspaceRelativePath("/ws", "/ws")).toBe("/ws");
    expect(workspaceRelativePath("/other/file.md", "/ws")).toBe("/other/file.md");
    expect(workspaceRelativePath("/workspace2/file.md", "/workspace")).toBe("/workspace2/file.md");
    expect(workspaceRelativePath("/workspace/file.md", null)).toBe("/workspace/file.md");
  });
});
