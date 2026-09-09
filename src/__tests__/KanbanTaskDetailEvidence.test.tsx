import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { KanbanTaskDetailContent } from "../components/kanban/KanbanTaskDetailContent";
import { KanbanTaskBacklink } from "../components/kanban/KanbanTaskBacklink";
import { deriveKanbanCards } from "../lib/kanbanBoard";
import { readWorkspaceFile } from "../services/workspace";
import type { KanbanRemoteCiRequest } from "../types";
import { renderWithProviders } from "./test-utils";
import {
  createTestStore,
  makeCiMonitorRecord,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories";

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async (path: string) => `disk:${path}`),
}));
vi.mock("../services/git", () => ({ listAllGitChanges: vi.fn(async () => []) }));

const taskPath = "/ws/epics/E0005/T0894-details";
const request: KanbanRemoteCiRequest = {
  requestId: "base-1",
  epicId: "E0005",
  epicPath: "/ws/epics/E0005",
  taskId: "T0894",
  taskPath,
  repository: { label: "app", owner: "owner", name: "app" },
  kind: "base",
  workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
  requiredChecks: [],
  targetBranch: "main",
  targetRef: "refs/heads/main",
  requiredSha: "abcdef1234567890",
  pullRequest: null,
  registeredAt: "2026-09-09T08:00:00Z",
  state: "failed",
  lastObservation: {
    runId: 7,
    runUrl: "https://github.com/owner/app/actions/runs/7",
    branch: "main",
    headSha: "abcdef1234567890",
    status: "completed",
    conclusion: "failure",
    observedAt: "2026-09-09T08:01:00Z",
    error: "Base build failed",
    checks: [],
  },
};

beforeEach(() => vi.clearAllMocks());

describe.each(["kanban", "cockpit"] as const)("%s shared PR/CI evidence", (mode) => {
  it("keeps absent evidence truthful", () => {
    const task = makeTaskSummary({ path: taskPath, kanban: null });
    const workspace = makePivanWorkspaceWithTasks([task]);
    renderWithProviders(
      <KanbanTaskDetailContent
        card={deriveKanbanCards(workspace.epics)[0]}
        mode={mode}
        onOpenArtifact={vi.fn()}
      />,
    );
    const section = screen.getByRole("region", { name: "PR/CI section" });
    expect(section).toHaveTextContent("No repository PR/CI metadata recorded.");
    expect(section).toHaveTextContent("No monitor result yet");
    expect(section).toHaveTextContent("No task-linked remote CI hygiene registered.");
    expect(within(section).queryByRole("link")).toBeNull();
  });
  it("keeps one entry per PR and distinct monitor/request/history facts with repair ownership", () => {
    const task = makeTaskSummary({
      id: "T0894",
      path: taskPath,
      kanban: makeKanbanMetadata({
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
                taskLink: null,
              },
              {
                number: 32,
                url: "https://github.com/owner/app/pull/32",
                state: "MERGED",
                ci: "passed",
                taskLink: null,
              },
            ],
          },
          {
            name: "other",
            baseBranch: "main",
            featureBranch: null,
            deployTarget: null,
            pullRequests: [{ number: 30, url: null, state: null, ci: "none", taskLink: null }],
          },
        ],
        remoteCi: {
          activeRequests: [request, { ...request, requestId: "pending", state: "pending" }],
          runHistory: Array.from({ length: 7 }, (_, i) => ({
            runId: i + 1,
            attempt: 1,
            runUrl: `https://github.com/owner/app/actions/runs/${i + 1}`,
            repository: request.repository,
            workflow: request.workflow,
            branch: "main",
            headSha: request.requiredSha,
            status: "completed",
            conclusion: "failure",
            observedAt: `2026-09-09T08:0${i}:00Z`,
            requestIds: [request.requestId],
            epicId: "E0005",
            taskId: "T0894",
            checks: [],
          })),
        },
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([task]);
    const repair = vi.fn();
    renderWithProviders(
      <KanbanTaskDetailContent
        card={deriveKanbanCards(workspace.epics)[0]}
        mode={mode}
        onOpenArtifact={vi.fn()}
        onRemoteCiRepair={mode === "kanban" ? repair : undefined}
        ciMonitorRecord={makeCiMonitorRecord({
          state: "passed",
          summary: "Monitor passed",
          checkedAt: "2026-09-09T08:02:00Z",
          error: "Recorded diagnostic",
          failingChecks: [
            {
              name: "Recorded failed check",
              status: "completed",
              conclusion: "failure",
              detailsUrl: "https://github.com/owner/app/runs/99",
            },
          ],
        })}
      />,
      {
        store: createTestStore({
          workspace: { ...createTestStore().getState().workspace, summary: workspace },
        }),
      },
    );
    const section = screen.getByRole("region", { name: "PR/CI section" });
    const prs = within(section).getByLabelText("Repository PR and CI evidence");
    expect(within(prs).getAllByRole("listitem")).toHaveLength(3);
    expect(prs).toHaveTextContent("app · #30:");
    expect(prs).toHaveTextContent("review MERGED · CI pending");
    expect(prs).toHaveTextContent("review MERGED · CI passed");
    expect(prs).toHaveTextContent("other · #30: #30 · review Not recorded · CI none");
    expect(
      within(section).getAllByRole("link", { name: "https://github.com/owner/app/pull/30" }),
    ).toHaveLength(1);
    expect(within(section).getByRole("group", { name: "CI monitor" })).toHaveTextContent(
      "Monitor passed · checked 2026-09-09T08:02:00Z · Recorded diagnostic",
    );
    expect(within(section).getByRole("link", { name: "Recorded failed check" })).toHaveAttribute(
      "href",
      "https://github.com/owner/app/runs/99",
    );
    const active = within(section).getByLabelText("Active remote CI requests");
    expect(active).toHaveTextContent("hosted checks failed");
    expect(active).toHaveTextContent("hosted checks pending");
    expect(active).toHaveTextContent("Base build failed");
    expect(active).toHaveTextContent("refs/heads/main@abcdef123456");
    expect(within(active).getAllByRole("link", { name: "Open run" })[0]).toHaveAttribute(
      "href",
      request.lastObservation!.runUrl,
    );
    const history = within(section).getByLabelText("Remote CI run history");
    expect(within(history).getAllByRole("listitem")).toHaveLength(5);
    expect(within(history).queryByRole("link", { name: "Run 2" })).toBeNull();
    expect(within(history).getByRole("link", { name: "Run 7" })).toHaveAttribute(
      "href",
      request.lastObservation!.runUrl,
    );
    if (mode === "kanban") {
      fireEvent.click(within(section).getByRole("button", { name: "Repair remote CI" }));
      expect(repair).toHaveBeenCalledExactlyOnceWith(task, request);
    } else expect(within(section).queryByRole("button", { name: "Repair remote CI" })).toBeNull();
    expect(screen.getByRole("button", { name: "Checklist" })).toBeEnabled();
    expect(screen.getByRole("heading", { name: "Operator next step" })).toBeDefined();
  });
});

describe("recorded task backlinks", () => {
  it.each([
    [
      "/ws/epics/E0008/T0049-other task/checklist.md",
      "/ws/epics/E0008/T0049-other task/checklist.md",
    ],
    ["../T0002-other/checklist.md", "/ws/epics/E0005/T0002-other/checklist.md"],
    ["checklist.md", `${taskPath}/checklist.md`],
    ["epics/E0008/T0049-other/checklist.md", "/ws/epics/E0008/T0049-other/checklist.md"],
    [
      "file:///ws/epics/E0008/T0049-other%20task/checklist.md",
      "/ws/epics/E0008/T0049-other task/checklist.md",
    ],
  ])("opens the actual target for %s", async (href, path) => {
    const { store } = renderWithProviders(<KanbanTaskBacklink taskPath={taskPath} href={href} />, {
      store: createTestStore({
        workspace: {
          ...createTestStore().getState().workspace,
          summary: makePivanWorkspaceWithTasks([]),
        },
      }),
    });
    fireEvent.click(screen.getByRole("link"));
    await waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledWith(path));
    await waitFor(() =>
      expect(Object.values(store.getState().tabs.byId)).toEqual([
        expect.objectContaining({ path, isReadOnly: true }),
      ]),
    );
  });

  it.each(["—", "", "#section", "javascript:alert(1)", "data:text/plain,unsafe", "file://%"])(
    "does not fabricate navigation for %s",
    (href) => {
      renderWithProviders(<KanbanTaskBacklink taskPath={taskPath} href={href} />);
      expect(screen.queryByRole("link")).toBeNull();
      expect(readWorkspaceFile).not.toHaveBeenCalled();
    },
  );

  it("leaves workspace-relative evidence unavailable without a selected workspace", () => {
    renderWithProviders(
      <KanbanTaskBacklink taskPath={taskPath} href="epics/E0008/T0049/checklist.md" />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("preserves external URLs without routing them as files", () => {
    renderWithProviders(<KanbanTaskBacklink taskPath={taskPath} href="https://example.com/task" />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://example.com/task");
    expect(screen.getByRole("link")).toHaveAttribute("target", "_blank");
    expect(readWorkspaceFile).not.toHaveBeenCalled();
  });

  it("retains the existing missing-file error and opens no fallback", async () => {
    vi.mocked(readWorkspaceFile).mockRejectedValueOnce(new Error("File not found"));
    const { store } = renderWithProviders(
      <KanbanTaskBacklink taskPath={taskPath} href="/ws/missing/checklist.md" />,
    );
    fireEvent.click(screen.getByRole("link"));
    await waitFor(() =>
      expect(store.getState().uiPrefs.workspaceError).toContain("File not found"),
    );
    expect(Object.values(store.getState().tabs.byId)).toEqual([]);
    expect(readWorkspaceFile).toHaveBeenCalledExactlyOnceWith("/ws/missing/checklist.md");
  });
});
