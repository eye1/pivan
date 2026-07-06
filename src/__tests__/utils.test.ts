import { describe, expect, it } from "vitest";
import { workspaceRelativePath } from "../utils";

describe("workspaceRelativePath", () => {
  it("returns workspace-relative paths when inside the root", () => {
    expect(workspaceRelativePath("/ws/epics/E0001/T001/checklist.md", "/ws")).toBe(
      "epics/E0001/T001/checklist.md",
    );
  });
});
