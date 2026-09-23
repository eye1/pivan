import { describe, expect, it, vi } from "vitest";
import { buildRemoteCiRepairPrompt } from "../features/monitoring/prompts/remoteCiRepairPrompt";
import { makeTaskSummary } from "./factories/index";

vi.mock("../services/promptTemplates", () => ({
  readWorkspacePromptTemplate: vi.fn(async () => ({
    id: "remote-ci-repair",
    relativePath: ".agents/prompts/remote-ci-repair.md",
    path: "/ws/.agents/prompts/remote-ci-repair.md",
    content:
      "Remote repair\n{{REMOTE_CI_EVIDENCE}}\nDo not dispatch, rerun, cancel, merge, deploy, force-push, bypass failed checks.",
  })),
}));

describe("remote CI repair prompt", () => {
  it("includes task-linked request/run provenance and safety boundaries", async () => {
    const prompt = await buildRemoteCiRepairPrompt({
      workspaceRoot: "/ws",
      task: makeTaskSummary({ id: "T0679", slug: "async-task-linked-remote-ci-hygiene" }),
      request: {
        requestId: "req-1",
        epicId: "E0007",
        epicPath: "epics/E0007-repohub-gui",
        taskId: "T0679",
        taskPath: "epics/E0007-repohub-gui/T0679-async-task-linked-remote-ci-hygiene",
        repository: { label: "repohub-gui", owner: "example-org", name: "repohub-gui" },
        kind: "base",
        workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
        requiredChecks: ["Rust Tests"],
        targetBranch: "main",
        targetRef: "refs/heads/main",
        requiredSha: "abc123",
        pullRequest: { number: 679, url: "https://github.com/example-org/repohub-gui/pull/679" },
        registeredAt: "2026-07-22T11:00:00Z",
        state: "failed",
        lastObservation: {
          runId: 42,
          runUrl: "https://github.com/example-org/repohub-gui/actions/runs/42",
          branch: "main",
          headSha: "def456",
          status: "completed",
          conclusion: "failure",
          observedAt: "2026-07-22T12:00:00Z",
          error: "Rust Tests failed",
          checks: [],
        },
      },
    });

    expect(prompt).toContain("T0679");
    expect(prompt).toContain("example-org/repohub-gui");
    expect(prompt).toContain("refs/heads/main");
    expect(prompt).toContain("Rust Tests failed");
    expect(prompt).toContain(
      "Do not dispatch, rerun, cancel, merge, deploy, force-push, bypass failed checks",
    );
  });
});
