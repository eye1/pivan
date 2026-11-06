import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import {
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";
import wireV1 from "../../tools/pivan-harness/tests/fixtures/exact-merge-control-v1.json";
import wireV2 from "../../tools/pivan-harness/tests/fixtures/exact-merge-control-v2.json";
import type { KanbanMergeDelegation, KanbanRemoteCiRequest } from "../shared/kanban";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../services/git", () => ({ listAllGitChanges: vi.fn(async () => []) }));
const request: KanbanRemoteCiRequest = {
  requestId: "exact-request",
  epicId: "E0005",
  epicPath: "/fixture/epics/E0005-demo",
  taskId: "T1425",
  taskPath: "/fixture/epics/E0005-demo/T1425-demo",
  repository: { owner: "example", name: "repo", label: null },
  kind: "feature",
  workflow: { name: "CI", path: null, id: null },
  requiredChecks: [],
  targetBranch: "feature",
  targetRef: "refs/heads/feature",
  requiredSha: "a".repeat(40),
  pullRequest: { number: 42, url: "https://github.com/example/repo/pull/42" },
  registeredAt: "2026-10-26T19:00:00Z",
  state: "merge-pending",
  lastObservation: null,
};
function metadata(control?: KanbanMergeDelegation) {
  return makeKanbanMetadata({
    remoteCi: {
      activeRequests: [{ ...request, ...(control ? { mergeDelegation: control } : {}) }],
      runHistory: [],
    },
  });
}

describe("exact merge handoff wire and fact-only presentation", () => {
  it.each([wireV1, wireV2])("round-trips version $version including opaque provenance", (wire) => {
    const data = metadata(wire as KanbanMergeDelegation);
    expect(parseKanbanJsonContent(stringifyKanbanMetadata(data))).toEqual(data);
    for (const mutation of [{ version: 3 }, { generation: 2 }, { state: "executing" }]) {
      expect(() =>
        stringifyKanbanMetadata(metadata({ ...wire, ...mutation } as KanbanMergeDelegation)),
      ).toThrow();
    }
  });
  it("rejects v1 session authority and malformed v2 provenance", () => {
    for (const control of [
      { ...wireV2, version: 1 },
      { ...wireV1, version: 2 },
      { ...wireV2, history: [{ ...wireV2.history[0], messageId: "a".repeat(64) }] },
      {
        ...wireV2,
        history: [
          { ...wireV2.history[0], session: { ...wireV2.history[0].session, submissionId: "fake" } },
        ],
      },
    ])
      expect(() => stringifyKanbanMetadata(metadata(control as KanbanMergeDelegation))).toThrow();
  });
  it.each([undefined, wireV1 as KanbanMergeDelegation, wireV2 as KanbanMergeDelegation])(
    "shows PR/check facts without any merge control or invocation (%j)",
    (control) => {
      const data = metadata(control);
      data.repositories = [
        {
          name: "repo",
          baseBranch: "main",
          featureBranch: "feature",
          deployTarget: null,
          pullRequests: [
            {
              number: 42,
              url: request.pullRequest!.url,
              state: "OPEN",
              ci: "pending",
              taskLink: null,
            },
          ],
        },
      ];
      const task = makeTaskSummary({ id: "T1425", path: request.taskPath, kanban: data });
      const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
      renderWithProviders(
        <KanbanTaskDetailContent card={card} mode="kanban" onOpenArtifact={vi.fn()} />,
      );
      expect(screen.getByRole("link", { name: request.pullRequest!.url! })).toHaveAttribute(
        "href",
        request.pullRequest!.url,
      );
      expect(screen.queryByRole("group", { name: "Exact unattended merge control" })).toBeNull();
      for (const name of [/Inspect queued merge/, /Delegate this exact merge/, /Revoke this merge/])
        expect(screen.queryByRole("button", { name })).toBeNull();
      expect(
        vi.mocked(invoke).mock.calls.filter(([command]) => command === "remote_ci_merge_control"),
      ).toEqual([]);
      expect(screen.getByRole("list", { name: "Historical remote CI requests" })).toHaveTextContent(
        "Historical queued controls are inert in this runtime",
      );
      expect(screen.getByRole("list", { name: "Historical remote CI requests" })).toHaveTextContent(
        "unattended merge retired — delivery session owns next action",
      );
    },
  );
});
