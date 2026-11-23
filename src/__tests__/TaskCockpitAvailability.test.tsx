import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { renderWithProviders } from "./test-utils";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { cockpitTabLabels } from "./factories/cockpitTabLabels";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { cockpitContentLoaded, taskRemembered } from "../store/slices/sessionsSlice";
import { cockpitRailPanelSet } from "../store/slices/uiPrefsSlice";
import { userTaskOpened } from "../features/workspace/state/selectionSlice";

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({ readWorkspaceFile: async () => "" });
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
vi.mock("../services/workspace", () => ({
  ...workspace.mocks,
  listTaskScreenshots: vi.fn(async () => []),
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/session-launch/hooks/usePiSessionShell")>()),
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: () => <div data-testid="pi-session-harness-dock" />,
}));

function loadSpec(
  store: ReturnType<typeof createTestStore>,
  sessionId: number,
  path: string,
  content: string,
) {
  store.dispatch(
    cockpitContentLoaded({
      sessionId,
      checklistPath: `${path}/checklist.md`,
      checklistContent: "# Checklist",
      tracePath: null,
      traceContent: null,
      frictionPath: null,
      frictionContent: null,
      planPath: `${path}/plan.md`,
      planContent: "# Plan",
      techSpecPath: `${path}/tech-spec.md`,
      techSpecContent: content,
    }),
  );
}

describe("Connected Cockpit assignment availability", () => {
  it.each([
    "plan",
    "tech-spec",
    "checklist",
    "trace",
    "friction",
    "smoke-screenshots",
    "git",
    "details",
  ] as const)(
    "projects hidden %s to Session without overwriting intent across assignment changes",
    (panel) => {
      const defaults = createTestStore().getState();
      // Git is offered only for a task that records a repository feature branch.
      const task = makeTaskSummary({
        id: "T1631",
        slug: "test",
        kanban: makeKanbanMetadata({
          repositories: [
            {
              name: "pivan",
              baseBranch: "main",
              featureBranch: "e0005-t1631-test",
              deployTarget: null,
              pullRequests: [],
            },
          ],
        }),
      });
      const store = createTestStore({
        workspace: { ...defaults.workspace, summary: makePivanWorkspaceWithTasks([task]) },
      });
      store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path }));
      loadSpec(store, 1, task.path, "");
      loadSpec(store, 2, task.path, "stale cached spec");
      store.dispatch(userTaskOpened({ epicId: "E0007", taskPath: task.path }));
      store.dispatch(userLiveSessionChanged(1));
      store.dispatch(cockpitRailPanelSet(panel));
      renderWithProviders(<TaskCockpitPane />, { store });
      const dock = screen.getByTestId("pi-session-harness-dock");
      expect(document.querySelector(`.tab-${panel}`)).not.toBeNull();
      act(() => store.dispatch(userLiveSessionChanged(2)));
      expect(cockpitTabLabels()).toEqual(["Session", "Indicators", "Diff", "Debug"]);
      expect(screen.getByText("No live task")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Session" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(document.querySelector(`.tab-${panel}`)).toBeNull();
      expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe(panel);
      expect(screen.getByTestId("pi-session-harness-dock")).toBe(dock);
      expect(dock.closest(".tab-session")).toBeVisible();
      act(() => store.dispatch(userLiveSessionChanged(1)));
      expect(document.querySelector(`.tab-${panel}`)).not.toBeNull();
      for (const [id, label] of [
        ["general", "Indicators"],
        ["diff", "Diff"],
        ["ai", "Debug"],
        ["session", "Session"],
      ] as const) {
        act(() => store.dispatch(cockpitRailPanelSet(id)));
        act(() => store.dispatch(userLiveSessionChanged(2)));
        expect(screen.getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "true");
        expect(document.querySelector(`.tab-${id}`)).not.toBeNull();
        act(() => store.dispatch(userLiveSessionChanged(1)));
      }
      act(() => store.dispatch(userLiveSessionChanged(2)));
      // Assignment may arrive before its catalog summary. It reveals controls, not navigation.
      act(() =>
        store.dispatch(taskRemembered({ sessionId: 2, taskPath: `${task.path}-uncatalogued` })),
      );
      // Friction, Smoke and Git stay hidden until their content or branch is known to exist.
      expect(cockpitTabLabels()).not.toContain("Git");
      expect(cockpitTabLabels()).not.toContain("Smoke");
      expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
      expect(screen.getByTestId("pi-session-harness-dock")).toBe(dock);
    },
  );

  it("uses explicit startup task context without remembered assignment or catalog summary", () => {
    const store = createTestStore();
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId: "startup",
        context: {
          runId: null,
          epicId: "E0005",
          taskId: "T1631",
          taskSlug: "test",
          taskPath: "/ws/epics/E0005-pivan/T1631-test",
        },
      }),
    );
    store.dispatch(userLiveSessionChanged(1));
    renderWithProviders(<TaskCockpitPane />, { store });
    expect(cockpitTabLabels()).not.toContain("Git");
    expect(cockpitTabLabels()).not.toContain("Smoke");
    expect(cockpitTabLabels()).not.toContain("Friction");
    expect(cockpitTabLabels()).not.toContain("Tech Spec");
  });
});
