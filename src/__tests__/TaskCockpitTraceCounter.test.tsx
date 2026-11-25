import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { projectTaskArtifacts } from "../features/cockpit/domain/artifactProjection";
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
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  readWorkspaceFile: workspace.mocks.readWorkspaceFile,
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

const path = "/ws/epics/E0007/T0001-test";
const entry = "### 2026-09-06 08:10 — Named\n- A change";
const traceButton = () => screen.getByRole("button", { name: /^Trace/ });
const badge = () => traceButton().querySelector(".task-cockpit-tab-badge")?.textContent ?? null;

beforeEach(() => {
  workspace.reset();
  shell.reset();
});

describe("Cockpit Trace counter", () => {
  it("uses the rendering parser for dated, note-less and date-only entries, excluding fenced examples", () => {
    const empty = { path: null, content: null };
    const count = (content: string | null) =>
      projectTaskArtifacts({
        checklist: empty,
        trace: { path: "trace.md", content },
        friction: empty,
        plan: empty,
        techSpec: empty,
      }).traceEntryCount;
    expect(count(null)).toBe(0);
    expect(count("")).toBe(0);
    expect(count("# Trace\n### Ordinary heading")).toBe(0);
    expect(
      count(
        `${entry}\n\n### 2026-09-07 08:10\n\n## 2026-09-08\n\n\`\`\`md\n### 2026-09-09 — Example\n\`\`\``,
      ),
    ).toBe(3);
  });

  it("refreshes without navigation, preserves cached failures, isolates sessions and keeps focus", async () => {
    const defaults = createTestStore().getState();
    const store = createTestStore({
      workspace: {
        ...defaults.workspace,
        summary: makePivanWorkspaceWithTasks([makeTaskSummary({ path })]),
      },
      harness: { ...defaults.harness, liveCockpitSessionId: 1 },
      uiPrefs: { ...defaults.uiPrefs, activeCockpitRailPanel: "plan" },
    });
    renderWithProviders(<TaskCockpitPane />, { store });
    const load = (sessionId: number, taskPath: string, content: string | null) => {
      store.dispatch(taskRemembered({ sessionId, taskPath }));
      store.dispatch(
        cockpitContentLoaded({
          sessionId,
          checklistPath: `${taskPath}/checklist.md`,
          checklistContent: "# Checklist",
          tracePath: `${taskPath}/trace.md`,
          traceContent: content,
          frictionPath: null,
          frictionContent: null,
          planPath: `${taskPath}/plan.md`,
          planContent: "# Plan",
        }),
      );
    };
    const refresh = () =>
      store.dispatch(
        refreshCockpitContentForTouchedFiles({ sessionId: 1, filePaths: [`${path}/trace.md`] }),
      );
    act(() => {
      load(1, path, entry);
      load(2, "/ws/T0002", `${entry}\n${entry}\n${entry}`);
    });
    expect(badge()).toBe("1");
    const button = traceButton();
    button.focus();
    workspace.mocks.readWorkspaceFile.mockResolvedValueOnce(`${entry}\n${entry}`);
    await act(async () => {
      await refresh();
    });
    expect(badge()).toBe("2");
    expect(traceButton()).toBe(button);
    expect(button).toHaveFocus();
    expect(screen.getByRole("button", { name: "Plan" })).toHaveAttribute("aria-pressed", "true");
    workspace.mocks.readWorkspaceFile.mockRejectedValueOnce(new Error("read failure"));
    await act(async () => {
      await refresh();
    });
    expect(badge()).toBe("2");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    workspace.mocks.readWorkspaceFile.mockResolvedValueOnce("# Trace");
    await act(async () => {
      await refresh();
    });
    expect(badge()).toBeNull();
    expect(button).toHaveAttribute("aria-pressed", "true");
    act(() => {
      store.dispatch(userLiveSessionChanged(2));
    });
    expect(badge()).toBe("3");
    act(() => {
      store.dispatch(sessionCleared(2));
      load(2, "/ws/T0003", null);
    });
    expect(badge()).toBeNull();
    act(() => {
      store.dispatch(userLiveSessionChanged(null));
    });
    expect(screen.queryByRole("button", { name: /^Trace/ })).toBeNull();
  });
});
