import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PiSessionShellProvider, PiSessionsSidebarPane } from "../surfaces/PiSessionPanel";
import { harnessSlice } from "../store/slices/harnessSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import {
  makeEpicSummary,
  makeTaskSummary,
  makeWorkspaceSummary,
  renderWithProviders,
} from "./test-utils";
import { createTestStore } from "./factories/store";

vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => null,
}));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
}));

const firstPath = "/ws/epics/E0001/T0001-first";
const secondPath = "/ws/epics/E0001/T0002-second";
function summary(first: number | null, second: number | null) {
  return makeWorkspaceSummary({
    epics: [
      makeEpicSummary({
        tasks: [
          makeTaskSummary({ path: firstPath, progressPercent: first }),
          makeTaskSummary({ path: secondPath, progressPercent: second }),
        ],
      }),
    ],
  });
}

function progress(label: string) {
  return screen.getByRole("tab", { name: new RegExp(label) }).getAttribute("aria-description");
}

describe("connected sidebar task progress", () => {
  it("refreshes background rows and resumed/current task associations without navigation writes", () => {
    const store = createTestStore();
    store.dispatch(summaryRefreshed(summary(0, 100)));
    for (const [cockpitSessionId, rpcSessionId, label, taskPath] of [
      [1, "implementation", "First task", firstPath],
      [2, "kanban-task-resume-2", "Resumed task", firstPath],
      [3, "another-task", "Second task", secondPath],
      [4, "chat", "Ordinary chat", null],
      [5, "guided-create-task-5", "Guided creation", firstPath],
    ] as const) {
      store.dispatch(
        harnessSlice.actions.piRpcSessionRegistered({
          cockpitSessionId,
          rpcSessionId,
          label,
          ...(taskPath
            ? {
                context: {
                  taskPath,
                  taskId: "T0001",
                  taskSlug: "first",
                  runId: null,
                  epicId: "E0001",
                },
              }
            : {}),
        }),
      );
    }
    renderWithProviders(
      <PiSessionShellProvider>
        <PiSessionsSidebarPane />
      </PiSessionShellProvider>,
      { store },
    );
    fireEvent.click(screen.getByRole("tab", { name: /Ordinary chat/ }));
    expect(progress("First task")).toBe("Task checklist progress: 0%");
    expect(progress("Resumed task")).toBe("Task checklist progress: 0%");
    expect(progress("Second task")).toBe("Task checklist progress: 100%");
    expect(progress("Ordinary chat")).toBeNull();
    expect(progress("Guided creation")).toBeNull();
    const before = store.getState();
    act(() => {
      store.dispatch(summaryRefreshed(summary(56, 75)));
    });
    expect(progress("First task")).toBe("Task checklist progress: 56%");
    expect(progress("Resumed task")).toBe("Task checklist progress: 56%");
    expect(progress("Second task")).toBe("Task checklist progress: 75%");
    act(() => {
      store.dispatch(taskRemembered({ sessionId: 2, taskPath: secondPath }));
    });
    expect(progress("Resumed task")).toBe("Task checklist progress: 75%");
    act(() => {
      store.dispatch(summaryRefreshed(summary(25, null)));
    });
    expect(progress("First task")).toBe("Task checklist progress: 25%");
    expect(progress("Resumed task")).toBeNull();
    expect(progress("Second task")).toBeNull();
    const after = store.getState();
    expect(after.harness).toBe(before.harness);
    expect(after.selection).toBe(before.selection);
    expect(after.tabs).toBe(before.tabs);
    expect(after.uiPrefs).toBe(before.uiPrefs);
    expect(screen.getByRole("tab", { name: /Ordinary chat/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    act(() => {
      store.dispatch(summaryRefreshed(makeWorkspaceSummary({ root: "/other" })));
    });
    expect(screen.getAllByRole("tab").every((row) => !row.hasAttribute("aria-description"))).toBe(
      true,
    );
  });
});
