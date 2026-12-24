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
  categories: [
    {
      ...counts,
      id: "docs",
      label: "Docs",
      headline: true,
      languages: [
        { ...counts, language: "Markdown" },
        {
          files: 1,
          linesAdded: 0,
          linesRemoved: 0,
          charsAdded: 0,
          charsRemoved: 0,
          language: "JSON",
        },
      ],
    },
  ],
  renameCount: 0,
  binaryFiles: 0,
};
const saved: HandoffChangeSize[] = [{ number: 11, size }];
const fence = `\n\n\`\`\`pivan-change-size\n${JSON.stringify([{ number: 4, changeSize: size }])}\n\`\`\``;
const marker = "<!-- pivan-needs-you -->";
const action = "\n\n**Needs you:**\n- Run this command:\n```sh\necho ready\n```";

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
  it("appends saved merged-PR records after all unmarked handoff text", () => {
    renderFeed(handoff("done", action));
    const label = screen.getByRole("heading", { name: "Change size", level: 4 });
    expect(label).toBeVisible();
    expect(label.closest("details")).toHaveClass("pi-task-handoff");
    expect(screen.getByText("echo ready").compareDocumentPosition(label)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(prHeadings()).toEqual(["PR #11"]);
    const chart = screen.getByRole("img", { name: /^Change size for PR #11, chars/ });
    expect(chart).toBeVisible();
    const docs = screen.getByRole("button", { name: /^Docs/ });
    expect(docs).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(docs);
    expect(chart).toHaveAccessibleName(/Markdown \(1\) \+10 −0/);
  });

  it.each([
    ["saved records", `\n${marker}${action}`, 11],
    ["embedded records before the marker", `${fence}\n${marker}${action}`, 4],
    ["embedded records at the end", `\n${marker}${action}${fence}`, 4],
  ] as const)("puts the chart from %s before the whole operator section", (_, tail, pr) => {
    const { container } = renderFeed(handoff("done", tail));
    const chart = screen.getByRole("img", {
      name: new RegExp(`^Change size for PR #${pr}, chars`),
    });
    expect(chart).toBeVisible();
    expect(prHeadings()).toEqual([`PR #${pr}`]);
    const elements = [
      screen.getByText("Status: done."),
      chart,
      screen.getByText("Needs you:"),
      screen.getByRole("listitem"),
      screen.getByText("echo ready"),
    ];
    for (const [index, element] of elements.slice(1).entries()) {
      expect(elements[index].compareDocumentPosition(element)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
    expect(container.textContent).not.toContain(marker);
    expect(container.textContent).not.toContain("pivan-change-size");
  });

  it.each([
    ["Cancelled", "cancelled", saved],
    ["no records", "done", []],
  ] as const)("shows the marked action but no chart for %s", (_, state, records) => {
    const { container } = renderFeed(handoff(state, `\n${marker}${action}`), records);
    expect(screen.getByText("Needs you:")).toBeVisible();
    expect(container.textContent).not.toContain(marker);
    expect(screen.queryByRole("heading", { name: "Change size", hidden: true })).toBeNull();
  });

  it("does not add saved charts to an unfinished reply", () => {
    renderFeed(handoff("unfinished"));
    expect(screen.queryByRole("heading", { name: "Change size", hidden: true })).toBeNull();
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
