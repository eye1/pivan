import { describe, expect, it } from "vitest";
import { buildProposedTaskApprovalPrompt } from "../shared/taskCreation";
import { makeTaskSummary } from "./factories/index";

describe("proposed task approval prompt", () => {
  it("describes a review-only approval session and forbids normal Start/task-start", () => {
    const prompt = buildProposedTaskApprovalPrompt({
      workspace: { root: "/ws" },
      task: makeTaskSummary({
        id: "T0178",
        slug: "repo-path-source-alias-support",
        path: "/ws/epics/E0001-harness-improvements/T0178-repo-path-source-alias-support",
        statusText: "🔵 Proposed",
        taskCreationState: "creating",
      }),
    });

    expect(prompt).toContain("proposal-approval session for T0178");
    expect(prompt).toContain("Target layer and Cost estimate");
    expect(prompt).toContain("Ask the operator to approve both Target layer and Cost estimate");
    expect(prompt).toContain("Only after explicit operator approval");
    expect(prompt).toContain("Do not run pivan-harness task-start");
    expect(prompt).toContain("Do not implement the proposed task");
    expect(prompt).not.toContain("approval has already been granted");
  });
});
