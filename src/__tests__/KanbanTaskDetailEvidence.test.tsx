import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import type { KanbanRemoteCiRequest } from "../shared/kanban";
import { inspectRemoteCiRepair } from "../services/remoteCiRepair";
vi.mock("../services/remoteCiRepair", () => ({ inspectRemoteCiRepair: vi.fn() }));
import { renderWithProviders } from "./test-utils";
import {
  makeCiMonitorRecord,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";

vi.mock("../services/git", () => ({ listAllGitChanges: vi.fn(async () => []) }));

const taskPath = "/ws/epics/E0005/T0914-details";
const request: KanbanRemoteCiRequest = {
  requestId: "base-1",
  epicId: "E0005",
  epicPath: "/ws/epics/E0005",
  taskId: "T0914",
  taskPath,
  repository: { label: "app", owner: "owner", name: "app" },
  kind: "base",
  workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
  requiredChecks: [],
  targetBranch: "main",
  targetRef: "refs/heads/main",
  requiredSha: "abcdef1234567890".padEnd(40, "0"),
  pullRequest: null,
  registeredAt: "2026-09-09T08:00:00Z",
  state: "failed",
  lastObservation: {
    runId: 7,
    runUrl: "https://github.com/owner/app/actions/runs/7",
    branch: "main",
    headSha: "abcdef1234567890".padEnd(40, "0"),
    status: "completed",
    conclusion: "failure",
    observedAt: "2026-09-09T08:01:00Z",
    error: "Base build failed",
    checks: [],
  },
};

beforeEach(() => vi.clearAllMocks());

function cardFor(kanban: ReturnType<typeof makeKanbanMetadata> | null) {
  const task = makeTaskSummary({ id: "T0914", path: taskPath, kanban });
  return deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
}

function expectNoEmptyGroups(section: HTMLElement) {
  expect(within(section).queryByRole("group", { name: "CI monitor" })).toBeNull();
  expect(within(section).queryByText("CI monitor")).toBeNull();
  expect(section).not.toHaveTextContent("No monitor result yet");
  expect(within(section).queryByRole("heading", { name: "Active remote CI requests" })).toBeNull();
  expect(section).not.toHaveTextContent("No active remote CI requests");
}

describe.each(["kanban", "cockpit"] as const)("%s shared PR/CI evidence", (mode) => {
  it.each([
    ["missing metadata", null, "No task-linked remote CI hygiene registered."],
    ["unregistered", makeKanbanMetadata(), "No task-linked remote CI hygiene registered."],
    [
      "empty records",
      makeKanbanMetadata({ remoteCi: { activeRequests: [], runHistory: [] } }),
      "No remote CI runs recorded.",
    ],
  ] as const)("keeps %s truthful without empty monitor/request groups", (_, metadata, message) => {
    renderWithProviders(
      <KanbanTaskDetailContent card={cardFor(metadata)} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    const section = screen.getByRole("region", { name: "PR/CI section" });
    expect(section).toHaveTextContent("No repository PR/CI metadata recorded.");
    expect(section).toHaveTextContent(message);
    expectNoEmptyGroups(section);
    expect(
      within(section).queryByRole("list", { name: "Historical remote CI requests" }),
    ).toBeNull();
    expect(within(section).queryByRole("link")).toBeNull();
  });

  it("preserves PR values and task-file navigation without rendering stored backlinks", () => {
    const card = cardFor(
      makeKanbanMetadata({
        repositories: [
          {
            name: "app",
            baseBranch: "main",
            featureBranch: "feature",
            deployTarget: null,
            pullRequests: [
              {
                number: 30,
                url: "https://github.com/owner/app/pull/30",
                state: "MERGED",
                ci: "pending",
                taskLink: `${taskPath}/checklist.md`,
              },
              {
                number: 32,
                url: "https://github.com/owner/app/pull/32",
                state: "OPEN",
                ci: "passed",
                taskLink: "https://example.com/task-backlink",
              },
            ],
          },
          {
            name: "other",
            baseBranch: "main",
            featureBranch: null,
            deployTarget: null,
            pullRequests: [
              { number: 30, url: null, state: null, ci: "none", taskLink: "checklist.md" },
            ],
          },
        ],
      }),
    );
    const open = vi.fn();
    renderWithProviders(<KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={open} />);
    const section = screen.getByRole("region", { name: "PR/CI section" });
    const prs = within(section).getByRole("list", { name: "Repository PR and CI evidence" });
    expect(within(prs).getAllByRole("listitem")).toHaveLength(3);
    expect(prs).toHaveTextContent("app · #30:");
    expect(prs).toHaveTextContent("review MERGED · CI pending");
    expect(prs).toHaveTextContent("review OPEN · CI passed");
    expect(prs).toHaveTextContent("other · #30: #30 · review Not recorded · CI none");
    expect(section).not.toHaveTextContent("task link");
    expect(section).not.toHaveTextContent("checklist.md");
    expect(section).not.toHaveTextContent(taskPath);
    expect(section).not.toHaveTextContent("https://example.com/task-backlink");
    expect(within(prs).getAllByRole("link")).toHaveLength(2);
    for (const link of within(prs).getAllByRole("link")) {
      expect(link).toHaveAttribute("href", link.textContent);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expectNoEmptyGroups(section);
    for (const label of ["Checklist", "Plan", "Trace", "kanban.json"]) {
      const button = screen.getByRole("button", { name: label });
      expect(button).toBeEnabled();
      fireEvent.click(button);
      expect(open).toHaveBeenLastCalledWith(
        card.task,
        label === "kanban.json" ? label : `${label.toLowerCase()}.md`,
      );
    }
    expect(screen.getByRole("heading", { name: "Task brief" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "General info" })).toBeDefined();
  });

  it.each(["passed", "failed", "unavailable"] as const)(
    "retains an existing %s monitor and its diagnostics",
    (state) => {
      renderWithProviders(
        <KanbanTaskDetailContent
          card={cardFor(makeKanbanMetadata())}
          mode={mode}
          onOpenArtifact={vi.fn()}
          ciMonitorRecord={makeCiMonitorRecord({
            state,
            summary: `Monitor ${state}`,
            checkedAt: "2026-09-09T08:02:00Z",
            error: "Recorded diagnostic",
            failingChecks: [
              {
                name: "Recorded failed check",
                status: "completed",
                conclusion: "failure",
                detailsUrl: "https://github.com/owner/app/runs/99",
              },
              {
                name: "Check without URL",
                status: "completed",
                conclusion: "failure",
                detailsUrl: null,
              },
            ],
          })}
        />,
      );
      const group = screen.getByRole("group", { name: "CI monitor" });
      expect(group).toHaveTextContent(
        `Monitor ${state} · checked 2026-09-09T08:02:00Z · Recorded diagnostic`,
      );
      const link = within(group).getByRole("link", { name: "Recorded failed check" });
      expect(link).toHaveAttribute("href", "https://github.com/owner/app/runs/99");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(group).toHaveTextContent("Check without URL — failure");
    },
  );

  describe.each([true, false])("repair callback supplied: %s", (hasRepair) => {
    it.each([
      ["pending", "hosted checks pending"],
      ["merge-pending", "unattended merge retired — delivery session owns next action"],
      ["failed", "historical failure — inspect current run"],
      ["unavailable", "remote runner unavailable"],
    ] as const)(
      "retains compact %s evidence and offers selection only for failed requests",
      (state, label) => {
        const activeRequest = { ...request, state };
        const card = cardFor(
          makeKanbanMetadata({ remoteCi: { activeRequests: [activeRequest], runHistory: [] } }),
        );
        const repair = vi.fn();
        renderWithProviders(
          <KanbanTaskDetailContent
            card={card}
            mode={mode}
            onOpenArtifact={vi.fn()}
            onRemoteCiRepair={hasRepair ? repair : undefined}
          />,
        );
        const section = screen.getByRole("region", { name: "PR/CI section" });
        expectNoEmptyGroups(section);
        const active = within(section).getByRole("list", { name: "Historical remote CI requests" });
        expect(active).toHaveTextContent("base · owner/app · CI");
        expect(active).toHaveTextContent(label);
        expect(active).toHaveTextContent("refs/heads/main@abcdef123456");
        expect(active).toHaveTextContent("Base build failed");
        expect(within(active).getByRole("link", { name: "Open run" })).toHaveAttribute(
          "href",
          request.lastObservation!.runUrl,
        );
        const button = within(active).queryByRole("button", {
          name: "Repair failed run",
        });
        if (hasRepair && state === "failed") {
          expect(button).toBeEnabled();
          expect(repair).not.toHaveBeenCalled();
        } else expect(button).toBeNull();
      },
    );
  });

  it("presents one proven shared failure and inspects its original owning request", async () => {
    const duplicate = { ...request, requestId: "base-2", requiredChecks: ["Harness"] };
    const run = {
      ...request.lastObservation!,
      attempt: 1,
      repository: request.repository,
      workflow: request.workflow,
      observedAt: "2026-09-09T08:01:00Z",
      requestIds: [request.requestId, duplicate.requestId],
      epicId: request.epicId,
      taskId: request.taskId,
    };
    const card = cardFor(
      makeKanbanMetadata({ remoteCi: { activeRequests: [request, duplicate], runHistory: [run] } }),
    );
    const onRepair = vi.fn();
    vi.mocked(inspectRemoteCiRepair).mockResolvedValue({
      runId: 7,
      attempt: 1,
      headSha: request.requiredSha,
      scope: "run-v1",
      selection: "complete-original-run",
      failures: [
        {
          jobId: 71,
          name: "Harness",
          jobUrl: "https://github.com/owner/app/actions/runs/7/job/71",
          conclusion: "failure",
        },
      ],
    });
    renderWithProviders(
      <KanbanTaskDetailContent
        card={card}
        mode={mode}
        onOpenArtifact={vi.fn()}
        onRemoteCiRepair={onRepair}
      />,
    );
    const active = screen.getByRole("list", { name: "Historical remote CI requests" });
    expect(within(active).getAllByRole("listitem")).toHaveLength(1);
    expect(active).toHaveTextContent("T0914");
    expect(active).toHaveTextContent("attempt 1");
    expect(active).toHaveTextContent("2 records · shared run");
    expect(active).toHaveTextContent("base-2");
    fireEvent.click(within(active).getByRole("button", { name: "Repair failed run" }));
    await screen.findByText("Whole run · 1 failed job");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(inspectRemoteCiRepair).toHaveBeenCalledWith(card.task.path, request.requestId);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onRepair).not.toHaveBeenCalled();
  });

  it("does not offer repair for a receipt-less or incomplete historical run", () => {
    const partial = {
      ...request,
      requestId: "partial",
      requiredSha: "short",
      lastObservation: request.lastObservation,
    };
    renderWithProviders(
      <KanbanTaskDetailContent
        card={cardFor(
          makeKanbanMetadata({
            remoteCi: {
              activeRequests: [{ ...request, lastObservation: null }, partial],
              runHistory: [],
            },
          }),
        )}
        mode={mode}
        onOpenArtifact={vi.fn()}
        onRemoteCiRepair={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Repair failed run" })).toBeNull();
    expect(inspectRemoteCiRepair).not.toHaveBeenCalled();
  });

  it("retains pending requests without observations or run URLs", () => {
    renderWithProviders(
      <KanbanTaskDetailContent
        card={cardFor(
          makeKanbanMetadata({
            remoteCi: {
              activeRequests: [
                { ...request, state: "pending", lastObservation: null },
                { ...request, requestId: "merge", state: "merge-pending", lastObservation: null },
              ],
              runHistory: [],
            },
          }),
        )}
        mode={mode}
        onOpenArtifact={vi.fn()}
      />,
    );
    const active = screen.getByRole("list", { name: "Historical remote CI requests" });
    expect(within(active).getAllByRole("listitem")).toHaveLength(2);
    expect(active).toHaveTextContent("hosted checks pending");
    expect(active).toHaveTextContent(
      "unattended merge retired — delivery session owns next action",
    );
    expect(active).toHaveTextContent("Historical queued controls are inert in this runtime");
    expect(within(active).queryByRole("link")).toBeNull();
  });

  it("shows the last five distinct history groups while retaining duplicate receipts", () => {
    const run = {
      runId: 7,
      attempt: 1,
      runUrl: request.lastObservation!.runUrl,
      repository: request.repository,
      workflow: request.workflow,
      branch: "main",
      headSha: request.requiredSha,
      status: "completed",
      conclusion: "success",
      observedAt: "2026-09-09T08:07:00Z",
      requestIds: [request.requestId],
      epicId: "E0005",
      taskId: "T0914",
      checks: [],
    };
    renderWithProviders(
      <KanbanTaskDetailContent
        card={cardFor(
          makeKanbanMetadata({
            remoteCi: {
              activeRequests: [],
              runHistory: [
                { ...run, runId: 1 },
                { ...run, runId: 2 },
                { ...run, runId: 3 },
                { ...run, runId: 4 },
                { ...run, runId: 5 },
                run,
                run,
              ],
            },
          }),
        )}
        mode={mode}
        onOpenArtifact={vi.fn()}
      />,
    );
    const history = screen.getByRole("list", { name: "Remote CI run history" });
    expect(within(history).getAllByRole("listitem")).toHaveLength(5);
    expect(
      within(history)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Run 2", "Run 3", "Run 4", "Run 5", "Run 7"]);
    expect(history).toHaveTextContent("2 receipts");
    expect(history).toHaveTextContent("attempt 1");
    for (const link of within(history).getAllByRole("link", { name: "Run 7" })) {
      expect(link).toHaveAttribute("href", run.runUrl);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noreferrer");
    }
    expect(history).toHaveTextContent("success · main@abcdef123456");
  });
});
