import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RemoteCiRepairControl } from "../features/kanban/ui/RemoteCiRepairControl";
import {
  inspectRemoteCiRepair,
  type RemoteCiRepairResult,
  type RemoteCiRepairInspection,
} from "../services/remoteCiRepair";
import { makeTaskSummary } from "./factories/index";
import type { KanbanRemoteCiRequest } from "../shared/kanban";
vi.mock("../services/remoteCiRepair", () => ({ inspectRemoteCiRepair: vi.fn() }));
const task = makeTaskSummary();
const request: KanbanRemoteCiRequest = {
  requestId: "selected",
  epicId: "E0005",
  epicPath: "/ws/epics/E0005-pivan",
  taskId: task.id,
  taskPath: task.path,
  repository: { label: "pivan", owner: "example", name: "pivan" },
  kind: "base",
  workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
  requiredChecks: [],
  targetBranch: "main",
  targetRef: "refs/heads/main",
  requiredSha: "a".repeat(40),
  registeredAt: "2026-11-03T00:00:00Z",
  state: "failed",
  lastObservation: null,
  pullRequest: null,
};
const snapshot: RemoteCiRepairInspection = {
  scope: "run-v1",
  selection: "exact-whole-run",
  runId: 42,
  attempt: 2,
  headSha: "a".repeat(40),
  failures: [
    {
      jobId: 1,
      name: "tests",
      jobUrl: "https://github.com/example/pivan/actions/runs/42/job/1",
      conclusion: "failure",
    },
    {
      jobId: 2,
      name: "tests",
      jobUrl: "https://github.com/example/pivan/actions/runs/42/job/2",
      conclusion: "timed_out",
    },
    {
      jobId: 3,
      name: "Required CI",
      jobUrl: "https://github.com/example/pivan/actions/runs/42/job/3",
      conclusion: "failure",
    },
  ],
};
const result: RemoteCiRepairResult = {
  key: "b".repeat(64),
  taskPath: "/ws/repair",
  taskId: "T0999",
  publication: { state: "published" },
  start: { state: "not-requested" },
  replayed: false,
  nextAction: "Normal Start",
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(inspectRemoteCiRepair).mockResolvedValue(snapshot);
});

async function inspect() {
  fireEvent.click(screen.getByText("Repair failed run"));
  await screen.findByText("Whole run · 3 failed jobs");
}

describe("explicit whole-run owning repair", () => {
  it.each(["create-only", "create-and-start"] as const)(
    "captures complete inventory and %s intent",
    async (action) => {
      const onRepair = vi.fn().mockResolvedValue(result);
      render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
      await inspect();
      expect(inspectRemoteCiRepair).toHaveBeenCalledWith(task.path, request.requestId);
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(screen.getByText("Create and start repair task")).toBeEnabled();
      expect(onRepair).not.toHaveBeenCalled();
      expect(screen.queryByText("tests · job 1 · failure")).toBeNull();
      const disclosure = screen.getByRole("button", { name: "Whole run · 3 failed jobs" });
      expect(disclosure).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(disclosure);
      expect(disclosure).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByText("tests · job 1 · failure")).toBeInTheDocument();
      expect(screen.getByText("tests · job 2 · timed_out")).toBeInTheDocument();
      expect(screen.getByText("Required CI · job 3 · failure")).toBeInTheDocument();
      fireEvent.click(
        screen.getByText(
          action === "create-only" ? "Create repair task only" : "Create and start repair task",
        ),
      );
      await waitFor(() =>
        expect(onRepair).toHaveBeenCalledExactlyOnceWith(task, request, snapshot.selection, action),
      );
      expect(await screen.findByRole("status")).toHaveTextContent(
        "T0999. Publication: published. Start: not-requested",
      );
    },
  );

  it("Cancel never publishes or starts, including a late inspection", async () => {
    let resolve!: (value: RemoteCiRepairInspection) => void;
    vi.mocked(inspectRemoteCiRepair).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const onRepair = vi.fn();
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    fireEvent.click(screen.getByText("Repair failed run"));
    fireEvent.click(screen.getByText("Cancel"));
    await act(async () => resolve(snapshot));
    expect(screen.queryByText("Create repair task only")).toBeNull();
    expect(onRepair).not.toHaveBeenCalled();
  });

  it.each([
    { ...snapshot, failures: [] },
    { ...snapshot, selection: "" },
    { ...snapshot, scope: undefined },
  ])("refuses empty or incompatible evidence without effects", async (value) => {
    vi.mocked(inspectRemoteCiRepair).mockResolvedValue(value as RemoteCiRepairInspection);
    const onRepair = vi.fn();
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    fireEvent.click(screen.getByText("Repair failed run"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Complete whole-run evidence unavailable",
    );
    expect(screen.queryByText("Create repair task only")).toBeNull();
    expect(onRepair).not.toHaveBeenCalled();
  });

  it("provider/capability refusal offers no fallback or creation", async () => {
    vi.mocked(inspectRemoteCiRepair).mockRejectedValue(new Error("incompatible app/runtime"));
    const onRepair = vi.fn();
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    fireEvent.click(screen.getByText("Repair failed run"));
    expect(await screen.findByRole("alert")).toHaveTextContent("incompatible app/runtime");
    expect(onRepair).not.toHaveBeenCalled();
  });

  it("busy creation prevents repeated effects and Cancel", async () => {
    let resolve!: (value: RemoteCiRepairResult) => void;
    const onRepair = vi.fn().mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    await inspect();
    fireEvent.click(screen.getByText("Create repair task only"));
    fireEvent.click(screen.getByText("Create and start repair task"));
    expect(screen.getByText("Cancel")).toBeDisabled();
    expect(onRepair).toHaveBeenCalledTimes(1);
    await act(async () => resolve(result));
  });

  it("shows the exact retained logical request when allocation is uncertain", async () => {
    const onRepair = vi.fn().mockResolvedValue({
      ...result,
      taskId: null,
      taskPath: null,
      publication: { state: "uncertain" },
      nextAction: "Reconcile this exact request; never recreate.",
    });
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    await inspect();
    fireEvent.click(screen.getByText("Create repair task only"));
    const status = await screen.findByText(/identity pending\. Publication: uncertain/);
    expect(status).toHaveTextContent("identity pending. Publication: uncertain");
    expect(status).toHaveTextContent(`Request: ${result.key}`);
    expect(onRepair).toHaveBeenCalledTimes(1);
  });

  it("published-but-unstarted outcome stays discoverable without a fallback session", async () => {
    const onRepair = vi.fn().mockResolvedValue({
      ...result,
      start: { state: "uncertain", message: "Inspect exact session; use Resume" },
    });
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    await inspect();
    fireEvent.click(screen.getByText("Create and start repair task"));
    expect(await screen.findByText(/Start: uncertain\. Inspect exact session/)).toHaveTextContent(
      "T0999. Publication: published. Start: uncertain. Inspect exact session; use Resume",
    );
    expect(onRepair).toHaveBeenCalledTimes(1);
  });
});
