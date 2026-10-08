import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { renderWithProviders } from "./test-utils";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";
import {
  cockpitContentLoaded,
  taskRemembered,
  sessionCleared,
} from "../store/slices/sessionsSlice";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import { refreshCockpitContentForTouchedFiles } from "../store/thunks/harnessThunks";

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({ readWorkspaceFile: async () => "" });
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
const { readWorkspaceFile: readWorkspaceFileMock } = workspace.mocks;
vi.mock("../services/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/workspace")>()),
  readWorkspaceFile: workspace.mocks.readWorkspaceFile,
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

const taskPath = "/ws/epics/E0007/T0001-test";
const finding = "### 2026-09-06 08:10 — Routed finding\n- Routed to: epic task";
const badge = () =>
  screen.getByRole("button", { name: /Friction/ }).querySelector(".task-cockpit-tab-badge");

function setup() {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    workspace: {
      ...defaults.workspace,
      summary: makePivanWorkspaceWithTasks([makeTaskSummary({ path: taskPath })]),
    },
    harness: { ...defaults.harness, liveCockpitSessionId: 1 },
    uiPrefs: { ...defaults.uiPrefs, activeCockpitRailPanel: "plan" },
  });
  renderWithProviders(<TaskCockpitPane />, { store });
  const load = (sessionId: number, path: string, frictionContent: string | null) => {
    store.dispatch(taskRemembered({ sessionId, taskPath: path }));
    store.dispatch(
      cockpitContentLoaded({
        sessionId,
        checklistPath: `${path}/checklist.md`,
        checklistContent: "# Checklist",
        tracePath: null,
        traceContent: null,
        frictionPath: `${path}/friction.md`,
        frictionContent,
        planPath: `${path}/plan.md`,
        planContent: "# Plan",
      }),
    );
  };
  const refresh = () =>
    store.dispatch(
      refreshCockpitContentForTouchedFiles({
        sessionId: 1,
        filePaths: [`${taskPath}/friction.md`],
      }),
    );
  return { store, load, refresh };
}

beforeEach(() => {
  workspace.reset();
  shell.reset();
});

describe("Cockpit Friction counter integration", () => {
  it("refreshes in the background, preserves cached content on read failure, and hides zero", async () => {
    const { load, refresh } = setup();
    act(() => {
      load(1, taskPath, finding);
    });
    expect(badge()?.textContent).toBe("1");
    expect(screen.getByRole("button", { name: "Plan" }).getAttribute("aria-pressed")).toBe("true");
    readWorkspaceFileMock.mockResolvedValueOnce(`${finding}\n\n${finding}`);
    await act(async () => {
      await refresh();
    });
    expect(badge()?.textContent).toBe("2");
    expect(screen.getByRole("button", { name: "Plan" }).getAttribute("aria-pressed")).toBe("true");
    readWorkspaceFileMock.mockRejectedValueOnce(new Error("Temporary read failure"));
    await act(async () => {
      await refresh();
    });
    expect(badge()?.textContent).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: /Friction/ }));
    expect(screen.getAllByText("Routed finding", { selector: ".trace-entry-title" })).toHaveLength(
      2,
    );
    expect(screen.getAllByText("Latest entry")).toHaveLength(1);
    expect(screen.getByText("Friction entry")).toBeDefined();
    expect(screen.getAllByText("Routed to: epic task")).toHaveLength(2);
    readWorkspaceFileMock.mockResolvedValueOnce(finding);
    await act(async () => {
      await refresh();
    });
    expect(badge()?.textContent).toBe("1");
    readWorkspaceFileMock.mockResolvedValueOnce("# Friction\n");
    await act(async () => {
      await refresh();
    });
    expect(badge()).toBeNull();
    expect(screen.getByRole("button", { name: /Friction/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("isolates counts across live sessions, task replacement, and no live context", () => {
    const { store, load } = setup();
    act(() => {
      load(1, taskPath, finding);
      load(2, "/ws/T0002", `${finding}\n${finding}`);
    });
    expect(badge()?.textContent).toBe("1");
    act(() => {
      store.dispatch(userLiveSessionChanged(2));
    });
    expect(badge()?.textContent).toBe("2");
    act(() => {
      load(1, taskPath, `${finding}\n${finding}\n${finding}`);
    });
    expect(badge()?.textContent).toBe("2");
    act(() => {
      store.dispatch(sessionCleared(2));
      load(2, "/ws/T0003", null);
    });
    expect(badge()).toBeNull();
    act(() => {
      store.dispatch(userLiveSessionChanged(1));
    });
    expect(badge()?.textContent).toBe("3");
    act(() => {
      store.dispatch(userLiveSessionChanged(null));
    });
    expect(badge()).toBeNull();
  });
});
