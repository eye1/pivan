import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import {
  HandoffChangeSizesContext,
  useTaskHandoffChangeSizes,
} from "../features/session-interaction/hooks/useHandoffChangeSizes";
import type { HandoffChangeSize } from "../features/session-interaction/domain/handoffChangeSizes";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { ChangeSize } from "../shared/changeSize";
import { makeKanbanMetadata, makePivanWorkspaceWithTasks, makeTaskInEpic } from "./factories";
import { renderHookWithProviders } from "./test-utils";

vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);

const counts = { files: 1, linesAdded: 1, linesRemoved: 0, charsAdded: 10, charsRemoved: 0 };
const size: ChangeSize = {
  schemaVersion: 1,
  baseCommit: "a".repeat(40),
  mergeCommit: "b".repeat(40),
  rulesSource: "default",
  rulesVersion: "1",
  fallback: { used: false, reason: null },
  truncated: false,
  totals: { headline: counts, all: counts },
  categories: [{ ...counts, id: "docs", label: "Docs", headline: true, languages: [] }],
  renameCount: 0,
  binaryFiles: 0,
};
const saved: HandoffChangeSize[] = [{ number: 11, size }];
const fence = `\n\n\`\`\`pivan-change-size\n${JSON.stringify([{ number: 4, changeSize: size }])}\n\`\`\``;

function handoff(state: string, tail = "") {
  return `## Task handoff <!-- pivan-task-handoff: ${state} -->\nStatus: ${state}.${tail}`;
}

function renderFeed(text: string, records: readonly HandoffChangeSize[] = saved) {
  return render(
    <HandoffChangeSizesContext value={records}>
      <ActivityFeed activityLog={[{ type: "text", delta: text, ts: 1 }]} isRunning={false} />
    </HandoffChangeSizesContext>,
  );
}

const prHeadings = () => screen.queryAllByRole("heading", { level: 5 }).map((h) => h.textContent);

describe("Done handoff change size from saved records", () => {
  it("attaches the session task's merged-PR records to a Done handoff without a block", () => {
    renderFeed(handoff("done"));
    const summary = screen.getByText("Change size", { selector: "summary" });
    expect(summary.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(summary);
    expect(prHeadings()).toEqual(["PR #11"]);
    expect(screen.getByRole("button", { name: "Characters" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("prefers a legacy embedded block and still hides its fence", () => {
    const { container } = renderFeed(handoff("done", fence));
    fireEvent.click(screen.getByText("Change size", { selector: "summary" }));
    expect(prHeadings()).toEqual(["PR #4"]);
    expect(container.textContent).not.toContain("pivan-change-size");
  });

  it.each([
    ["Cancelled", handoff("cancelled"), saved],
    ["unfinished", handoff("unfinished"), saved],
    ["no records", handoff("done"), []],
  ] as const)("shows no section for %s", (_, text, records) => {
    renderFeed(text, records);
    expect(screen.queryByText("Change size", { selector: "summary" })).toBeNull();
  });

  it("resolves records from the cockpit session's task in the workspace summary", () => {
    const pr = (number: number, state: string) => ({
      number,
      url: `https://github.com/o/r/pull/${number}`,
      state,
      ci: null,
      taskLink: null,
      changeSize: { ...size, measuredAt: "2026-12-13T00:00:00Z" },
    });
    const task = makeTaskInEpic({
      path: "/ws/epics/E0001-x/T0001-x",
      kanban: makeKanbanMetadata({
        repositories: [
          {
            name: "r",
            baseBranch: "main",
            featureBranch: "f",
            deployTarget: null,
            pullRequests: [pr(5, "MERGED"), pr(6, "OPEN")],
          },
        ],
      }),
    });
    const { result, store } = renderHookWithProviders(() => useTaskHandoffChangeSizes(40));
    expect(result.current).toEqual([]);
    act(() => {
      store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([task])));
      store.dispatch({
        type: "harness/piRpcSessionRegistered",
        payload: {
          cockpitSessionId: 40,
          rpcSessionId: "kanban-task-x",
          context: { taskPath: task.path, taskId: "T0001", taskSlug: "x" },
        },
      });
    });
    expect(result.current.map(({ number }) => number)).toEqual([5]);
  });
});
