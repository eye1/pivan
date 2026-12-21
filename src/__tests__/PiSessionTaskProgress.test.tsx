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

function tab(label: string) {
  return screen.getByRole("tab", { name: new RegExp(label) });
}

function expectProgress(label: string, percent: number | null) {
  const expected = percent == null ? /^Implementation task$/ : new RegExp(`\\b${percent}%$`);
  expect(tab(label)).toHaveAccessibleDescription(expected);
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
    const sidebarWording = {
      "First task": "Implementation task · Task checklist progress: 0%",
      "Ordinary chat": "AI session",
      "Guided creation": "Create task",
    };
    for (const [label, description] of Object.entries(sidebarWording))
      expect(tab(label)).toHaveAccessibleDescription(description);
    expectProgress("Resumed task", 0);
    expectProgress("Second task", 100);
    const before = store.getState();
    act(() => {
      store.dispatch(summaryRefreshed(summary(56, 75)));
    });
    expectProgress("First task", 56);
    expectProgress("Resumed task", 56);
    expectProgress("Second task", 75);
    act(() => {
      store.dispatch(taskRemembered({ sessionId: 2, taskPath: secondPath }));
    });
    expectProgress("Resumed task", 75);
    act(() => {
      store.dispatch(summaryRefreshed(summary(25, null)));
    });
    expectProgress("First task", 25);
    expectProgress("Resumed task", null);
    expectProgress("Second task", null);
    const after = store.getState();
    expect(after.harness).toBe(before.harness);
    expect(after.selection).toBe(before.selection);
    expect(after.tabs).toBe(before.tabs);
    expect(after.uiPrefs).toBe(before.uiPrefs);
    expect(tab("Ordinary chat")).toHaveAttribute("aria-selected", "true");
    act(() => {
      store.dispatch(summaryRefreshed(makeWorkspaceSummary({ root: "/other" })));
    });
    for (const row of screen.getAllByRole("tab")) {
      expect(row).not.toHaveAccessibleDescription(/\d+%/);
      expect(row.querySelector(".pi-session-tab-progress-fill")).toBeNull();
    }
  });
});
