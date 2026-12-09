import { act, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { useClosedTaskPullRequests } from "../features/kanban/hooks/useClosedTaskPullRequests";
import { summaryRefreshed, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderHookWithProviders } from "./test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const checkedAt = "2026-12-09T14:00:00Z";
const repo = { name: "pivan", baseBranch: null, featureBranch: null, deployTarget: null };
const urlFor = (number: number) => `https://github.com/eye1/pivan/pull/${number}`;
const keyFor = (number: number) => JSON.stringify([repo.name, String(number)]);
const taskWithPR = (number: number) =>
  makeTaskSummary({
    id: `T000${number}`,
    path: `/ws/epics/E0001-test/T000${number}-pr`,
    statusText: "✅ Done",
    terminalAt: new Date().toISOString(),
    kanban: makeKanbanMetadata({
      repositories: [
        {
          ...repo,
          pullRequests: [
            {
              number,
              url: urlFor(number),
              state: "open",
              ci: null,
              taskLink: null,
            },
          ],
        },
      ],
    }),
  });

it("checks load and newly closed candidates once, including failures and remounts", async () => {
  const mock = vi.mocked(invoke);
  mock.mockReset();
  let rejectFirst!: (error: string) => void;
  mock.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectFirst = reject;
      }),
  );
  mock.mockResolvedValueOnce({ state: "MERGED", checkedAt, prNumber: 2, prUrl: urlFor(2) });
  const store = createTestStore();
  const initial = makePivanWorkspaceWithTasks([
    taskWithPR(1),
    {
      ...taskWithPR(2),
      statusText: "🟡 In progress",
    },
  ]);
  const view = renderHookWithProviders(() => useClosedTaskPullRequests(true), { store });
  act(() => {
    store.dispatch(workspaceLoaded(initial));
  });
  expect(mock.mock.calls).toEqual([
    ["query_pull_request_state", { prRef: urlFor(1), repoPath: null }],
  ]);
  const refreshed = makePivanWorkspaceWithTasks([taskWithPR(1), taskWithPR(1), taskWithPR(2)]);
  act(() => {
    store.dispatch(summaryRefreshed(refreshed));
  });
  await waitFor(() =>
    expect(store.getState().pullRequestStates[keyFor(2)]).toEqual({
      status: "checked",
      state: "MERGED",
      checkedAt,
    }),
  );
  expect(mock).toHaveBeenNthCalledWith(2, "query_pull_request_state", {
    prRef: urlFor(2),
    repoPath: null,
  });
  view.unmount();
  renderHookWithProviders(() => useClosedTaskPullRequests(true), { store });
  await act(async () => {
    rejectFirst("Network unavailable");
  });
  act(() => {
    store.dispatch(summaryRefreshed({ ...refreshed }));
  });
  expect(store.getState().pullRequestStates[keyFor(1)]).toEqual({
    status: "failed",
    error: "Network unavailable",
  });
  expect(mock).toHaveBeenCalledTimes(2);
});

it("bounds simultaneous lookups and fills the next slot when a PR check settles", async () => {
  const mock = vi.mocked(invoke);
  mock.mockReset();
  const completions: Array<() => void> = [];
  mock.mockImplementation(
    () =>
      new Promise((_, reject) => {
        completions.push(() => reject("Fixture unavailable"));
      }),
  );
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([1, 2, 3, 4, 5].map(taskWithPR))));
  renderHookWithProviders(() => useClosedTaskPullRequests(true), { store });
  expect(mock).toHaveBeenCalledTimes(4);
  await act(async () => completions[0]());
  expect(mock).toHaveBeenCalledTimes(5);
  await act(async () => {
    completions.slice(1).forEach((finish) => finish());
  });
  expect(mock).toHaveBeenCalledTimes(5);
});
