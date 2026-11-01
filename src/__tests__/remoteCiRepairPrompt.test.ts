import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { buildRemoteCiRepairPrompt } from "../features/monitoring/prompts/remoteCiRepairPrompt";
import { makeTaskSummary } from "./factories/index";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

// Exercise the authoritative compiled asset through the public builder, not copied prose.
const template = {
  id: "remote-ci-repair",
  relativePath: "harness-prompts/remote-ci-repair.md",
  path: "pivan-bundled://harness-prompts/remote-ci-repair.md",
  content: readFileSync("src-tauri/harness-prompts/remote-ci-repair.md", "utf8"),
};

describe("remote CI repair prompt", () => {
  it.each(["Done", "In progress"])(
    "renders execution-first repair and trace-only boundaries for a %s task",
    async (statusText) => {
      vi.mocked(invoke).mockResolvedValue(template);
      const prompt = await buildRemoteCiRepairPrompt({
        workspaceRoot: "/ws",
        task: makeTaskSummary({
          id: "T0679",
          slug: "async-task-linked-remote-ci-hygiene",
          statusText,
        }),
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
      expect(prompt).toContain("Repository owner: example-org");
      expect(prompt).toContain("Repository name: repohub-gui");
      expect(prompt).toContain("refs/heads/main");
      expect(prompt).toContain("Rust Tests failed");
      expect(prompt).toContain(`Task status: ${statusText}`);
      expect(prompt).toContain("Request ID: req-1");
      expect(prompt).toContain("Required SHA: abc123");
      expect(prompt).toContain("Latest observation head: def456");
      expect(prompt).toContain("actions/runs/42");
      expect(prompt).not.toContain("{{REMOTE_CI_EVIDENCE}}");
      expect(invoke).toHaveBeenLastCalledWith("read_workspace_prompt_template", {
        id: "remote-ci-repair",
      });

      // Substantive authority/delivery contracts, not an editorial full-text snapshot.
      expect(prompt).toMatch(/shared remote CI[\s\S]*bottleneck/);
      expect(prompt).toMatch(/[Dd]iagnose, implement, validate and deliver[\s\S]*in this session/);
      expect(prompt).toMatch(/scoped operator override[\s\S]*dedicated flow only/);
      expect(prompt).toMatch(/No new repair ticket, task reopening or another routine approval/);
      expect(prompt).toMatch(/notification never grants repair consent/);
      expect(prompt).toMatch(
        /direct main delivery only when[\s\S]*rules AND branch protections positively permit/,
      );
      expect(prompt).toMatch(
        /Unknown, protected or disallowed[\s\S]*feature worktree and ordinary PR/,
      );
      expect(prompt).toMatch(/non-force update[\s\S]*never the shared primary checkout/);
      expect(prompt).toMatch(
        /Preserve required review, checked-merge, HITL and failed-check\/guardrail protections/,
      );
      expect(prompt).toMatch(/not unattended queued-merge delegation/);
      expect(prompt).toMatch(/No protection bypass, force-pushing main, manual deploy\/release/);
      expect(prompt).toMatch(/Repair deterministic failures rather than rerunning unchanged/);
      expect(prompt).toMatch(/One same-content retry\/rerun[\s\S]*evidence-backed transient/);
      expect(prompt).toMatch(
        /Stop for ambiguous[\s\S]*credentials\/network[\s\S]*concurrently owned[\s\S]*Stop\/Pause/,
      );
      expect(prompt).toMatch(/helper refusals remain binding/);
      expect(prompt).toMatch(/append one truthful after-action delta[\s\S]*trace\.md/);
      expect(prompt).toMatch(
        /Do not manually edit[\s\S]*checklist, plan, Kanban, scheduler, terminal readiness\/evidence[\s\S]*Done remains Done/,
      );
      expect(prompt).toMatch(
        /Do not run the general task-state sweep, lane transition or task finalizer/,
      );
      expect(prompt).toMatch(/Preserve adverse observations[\s\S]*no clearing evidence/);
      expect(prompt).not.toMatch(/needs a separately authorized task|Preserve normal worktree, PR/);
    },
  );

  it("keeps unknown and history evidence literal with the actual bundled template", async () => {
    vi.mocked(invoke).mockResolvedValue(template);
    const prompt = await buildRemoteCiRepairPrompt({
      workspaceRoot: "/ws",
      task: { id: "T0679", slug: "fixture", path: "/ws/task", statusText: null },
      request: {
        requestId: "unknown-evidence",
        epicId: "E0005",
        epicPath: "/ws/epics/E0005",
        taskId: "T0679",
        taskPath: "/ws/task",
        repository: { label: "fixture", owner: "example", name: "fixture" },
        kind: "base",
        workflow: { name: null, path: null, id: null },
        requiredChecks: [],
        targetBranch: "main",
        targetRef: "refs/heads/main",
        requiredSha: "literal {{REMOTE_CI_EVIDENCE}}",
        registeredAt: "2026-10-08T00:00:00Z",
        state: "unavailable",
        pullRequest: null,
        lastObservation: null,
      },
      run: {
        runId: 42,
        attempt: 1,
        runUrl: "https://github.com/example/fixture/actions/runs/42",
        repository: { label: "fixture", owner: "example", name: "fixture" },
        workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
        branch: "main",
        headSha: "abc123",
        status: "completed",
        conclusion: "failure",
        observedAt: "2026-10-08T00:00:00Z",
        requestIds: ["unknown-evidence"],
        epicId: "E0005",
        taskId: "T0679",
        checks: [],
      },
    });
    expect(prompt).toContain("Task status: unknown");
    expect(prompt).toContain("Workflow: unknown");
    expect(prompt).toContain("Required checks: workflow-level");
    expect(prompt).toContain("Latest observation run: unknown");
    expect(prompt).toContain("Required SHA: literal {{REMOTE_CI_EVIDENCE}}");
    expect(prompt).toContain("History run: https://github.com/example/fixture/actions/runs/42");
    expect(prompt).toContain("History conclusion: failure");
  });
});
