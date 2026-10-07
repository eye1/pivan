import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { MergeDelegationControl } from "../features/kanban/ui/MergeDelegationControl";
import type { KanbanRemoteCiRequest } from "../shared/kanban";
import type { MergeControlInspection } from "../services/mergeDelegation";
import {
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import { makeKanbanMetadata } from "./factories/index";
import wireControl from "../../tools/pivan-harness/tests/fixtures/exact-merge-control-v1.json";
import type { KanbanMergeDelegation } from "../shared/kanban";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const request: KanbanRemoteCiRequest = {
  requestId: "exact-request",
  epicId: "E0005",
  epicPath: "/fixture/epics/E0005-demo",
  taskId: "T1230",
  taskPath: "/fixture/epics/E0005-demo/T1230-demo",
  repository: { owner: "example", name: "repo", label: null },
  kind: "feature",
  workflow: { name: "CI", path: null, id: null },
  requiredChecks: [],
  targetBranch: "feature",
  targetRef: "refs/heads/feature",
  requiredSha: "a".repeat(40),
  pullRequest: { number: 42, url: "https://github.com/example/repo/pull/42" },
  registeredAt: "2026-10-07T00:00:00Z",
  state: "merge-pending",
  lastObservation: null,
};
const inspected: MergeControlInspection = {
  taskPath: request.taskPath,
  requestId: request.requestId,
  headSha: request.requiredSha,
  repository: request.repository,
  pullRequest: { number: 42, url: "https://github.com/example/repo/pull/42" },
  baseBranch: "main",
  generation: 0,
  state: "not-granted",
  inFlight: false,
  message: "Exact action",
  control: null,
};

beforeEach(() => vi.clearAllMocks());
describe("exact unattended merge UI and real invoke adapter", () => {
  it("round-trips shared control wire and rejects unsupported versions without inventing grants", () => {
    const control = wireControl as KanbanMergeDelegation;
    const metadata = makeKanbanMetadata({
      remoteCi: { activeRequests: [{ ...request, mergeDelegation: control }], runHistory: [] },
    });
    expect(parseKanbanJsonContent(stringifyKanbanMetadata(metadata))).toEqual(metadata);
    for (const mutation of [{ version: 2 }, { generation: 2 }, { state: "executing" }]) {
      const changed = {
        ...metadata,
        remoteCi: {
          ...metadata.remoteCi,
          activeRequests: [{ ...request, mergeDelegation: { ...control, ...mutation } }],
        },
      };
      expect(() => stringifyKanbanMetadata(changed as typeof metadata)).toThrow();
    }
  });

  it("a later saved revoke outranks a delayed grant acknowledgment", async () => {
    let finish: ((value: MergeControlInspection) => void) | undefined;
    vi.mocked(invoke)
      .mockImplementationOnce(() => Promise.resolve(inspected))
      .mockImplementationOnce(
        () =>
          new Promise<MergeControlInspection>((resolve) => {
            finish = resolve;
          }),
      );
    const view = render(<MergeDelegationControl taskPath={request.taskPath} request={request} />);
    fireEvent.click(screen.getByRole("button", { name: "Inspect queued merge" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delegate this exact merge" }));
    view.rerender(
      <MergeDelegationControl
        taskPath={request.taskPath}
        request={{
          ...request,
          mergeDelegation: {
            ...(wireControl as KanbanMergeDelegation),
            generation: 2,
            state: "revoked",
          },
        }}
      />,
    );
    expect(finish).toBeDefined();
    finish?.({ ...inspected, generation: 1, state: "granted" });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("stale acknowledgment"),
    );
    expect(screen.queryByRole("button", { name: "Delegate this exact merge" })).toBeNull();
  });
  it("inspection grants nothing; explicit grant/revoke carry displayed identity and acknowledged generation", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce(inspected)
      .mockResolvedValueOnce({ ...inspected, generation: 1, state: "granted" })
      .mockResolvedValueOnce({
        ...inspected,
        generation: 2,
        state: "revoked",
        inFlight: true,
        message: "Effect in flight/unknown; no rollback",
      });
    render(<MergeDelegationControl taskPath={request.taskPath} request={request} />);
    expect(invoke).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Delegate this exact merge" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Inspect queued merge" }));
    const grant = await screen.findByRole("button", { name: "Delegate this exact merge" });
    expect(screen.getByText(/head aaaa/)).toHaveTextContent("main");
    expect(invoke).toHaveBeenCalledTimes(1);
    fireEvent.click(grant);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("granted"));
    expect(invoke).toHaveBeenNthCalledWith(2, "remote_ci_merge_control", {
      taskPath: request.taskPath,
      requestId: request.requestId,
      action: "grant",
      expectedHead: request.requiredSha,
      baseBranch: "main",
      generation: "0",
    });
    fireEvent.click(screen.getByRole("button", { name: "Revoke this merge" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("in flight/unknown"));
    expect(invoke).toHaveBeenNthCalledWith(
      3,
      "remote_ci_merge_control",
      expect.objectContaining({ action: "revoke", generation: "1" }),
    );
    expect(screen.getByRole("button", { name: "Delegate this exact merge" })).toBeDisabled();
  });

  it("stale/native refusal remains visible and requires new inspection, not silent retry", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce(inspected)
      .mockRejectedValueOnce(new Error("stale generation"));
    render(<MergeDelegationControl taskPath={request.taskPath} request={request} />);
    fireEvent.click(screen.getByRole("button", { name: "Inspect queued merge" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delegate this exact merge" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("stale generation"));
    expect(screen.queryByRole("button", { name: "Delegate this exact merge" })).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
