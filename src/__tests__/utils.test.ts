import { describe, expect, it } from "vitest";
import { formatRhTaskCommand, workspaceRelativePath } from "../utils";

describe("formatRhTaskCommand", () => {
  it("formats the documented cross-epic shorthand", () => {
    expect(formatRhTaskCommand("E0007", "T028")).toBe("/rh-task 28 in epic 7");
  });

  it("falls back to epic/task form if IDs are not parseable", () => {
    expect(formatRhTaskCommand("E-odd", "T028")).toBe("/rh-task E-odd/T028");
  });
});

describe("workspaceRelativePath", () => {
  it("returns workspace-relative paths when inside the root", () => {
    expect(workspaceRelativePath("/ws/epics/E0001/T001/checklist.md", "/ws")).toBe(
      "epics/E0001/T001/checklist.md",
    );
  });
});
