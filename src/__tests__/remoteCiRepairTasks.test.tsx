import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RemoteCiRepairControl } from "../features/kanban/ui/RemoteCiRepairControl";
import { inspectRemoteCiRepair, type RemoteCiRepairResult } from "../services/remoteCiRepair";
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
  vi.mocked(inspectRemoteCiRepair).mockResolvedValue({
    runId: 42,
    attempt: 2,
    headSha: "a".repeat(40),
    failures: [
      { jobId: 1, name: "tests", selection: "exact-job-1" },
      { jobId: 2, name: "tests", selection: "exact-job-2" },
    ],
  });
});

describe("explicit owning repair selection", () => {
  it.each(["create-only", "create-and-start"] as const)(
    "captures exact duplicate-label job identity and %s intent",
    async (action) => {
      const onRepair = vi.fn().mockResolvedValue(result);
      render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
      fireEvent.click(screen.getByText("Select failed job for repair task"));
      const select = await screen.findByRole("combobox", { name: "Failed job" });
      expect(inspectRemoteCiRepair).toHaveBeenCalledWith(task.path, request.requestId);
      expect(screen.getByText("Create and start repair task")).toBeDisabled();
      expect(onRepair).not.toHaveBeenCalled();
      expect(screen.getByRole("option", { name: "tests · job 1" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "tests · job 2" })).toBeInTheDocument();
      fireEvent.change(select, { target: { value: "2" } });
      fireEvent.click(
        screen.getByText(
          action === "create-only" ? "Create repair task only" : "Create and start repair task",
        ),
      );
      await waitFor(() =>
        expect(onRepair).toHaveBeenCalledExactlyOnceWith(task, request, "exact-job-2", action),
      );
      expect(await screen.findByRole("status")).toHaveTextContent(
        "T0999. Publication: published. Start: not-requested",
      );
    },
  );

  it("Cancel never publishes or starts, including a late inspection", async () => {
    let resolve!: (value: Awaited<ReturnType<typeof inspectRemoteCiRepair>>) => void;
    vi.mocked(inspectRemoteCiRepair).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const onRepair = vi.fn();
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    fireEvent.click(screen.getByText("Select failed job for repair task"));
    fireEvent.click(screen.getByText("Cancel"));
    resolve({ runId: 42, attempt: 2, headSha: "a".repeat(40), failures: [] });
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    expect(onRepair).not.toHaveBeenCalled();
  });

  it("provider/capability refusal offers no fallback or creation", async () => {
    vi.mocked(inspectRemoteCiRepair).mockRejectedValue(new Error("incompatible app/runtime"));
    const onRepair = vi.fn();
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    fireEvent.click(screen.getByText("Select failed job for repair task"));
    expect(await screen.findByRole("alert")).toHaveTextContent("incompatible app/runtime");
    expect(onRepair).not.toHaveBeenCalled();
  });

  it("shows the exact retained logical request when allocation is uncertain", async () => {
    const onRepair = vi
      .fn()
      .mockResolvedValue({
        ...result,
        taskId: null,
        taskPath: null,
        publication: { state: "uncertain" },
        nextAction: "Reconcile this exact request; never recreate.",
      });
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    fireEvent.click(screen.getByText("Select failed job for repair task"));
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "1" } });
    fireEvent.click(screen.getByText("Create repair task only"));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("identity pending. Publication: uncertain");
    expect(status).toHaveTextContent(`Request: ${result.key}`);
    expect(onRepair).toHaveBeenCalledTimes(1);
  });

  it("published-but-unstarted outcome remains discoverable without a fallback session", async () => {
    const onRepair = vi.fn().mockResolvedValue({
      ...result,
      start: { state: "uncertain", message: "Inspect exact session; use Resume" },
    });
    render(<RemoteCiRepairControl task={task} request={request} onRepair={onRepair} />);
    fireEvent.click(screen.getByText("Select failed job for repair task"));
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "1" } });
    fireEvent.click(screen.getByText("Create and start repair task"));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "T0999. Publication: published. Start: uncertain. Inspect exact session; use Resume",
    );
    expect(onRepair).toHaveBeenCalledTimes(1);
  });
});
