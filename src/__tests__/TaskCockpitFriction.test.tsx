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
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { cockpitRailPanelSet } from "../store/slices/uiPrefsSlice";
import { refreshCockpitContentForTouchedFiles } from "../store/thunks/harnessThunks";
vi.mock("../services/promptTemplates", async () => {
  const { bundledPrompt } = await import("./fixtures/bundledPrompts");
  return { readWorkspacePromptTemplate: vi.fn(async (id: string) => bundledPrompt(id as never)) };
});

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
const frictionTab = () => screen.queryByRole("button", { name: /Friction/ });
const badge = () => frictionTab()?.querySelector(".task-cockpit-tab-badge") ?? null;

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
  it("launches the clicked duplicate/tied card with a source snapshot before destination navigation", async () => {
    const { store, load } = setup();
    const heading = "### 2026-10-20 13:39 — Duplicate";
    const sourceFile = "/Pi sessions/source [1];'literal'.jsonl";
    act(() => {
      store.dispatch(sessionConnecting("source"));
      store.dispatch(piRpcSessionRegistered({ rpcSessionId: "source", cockpitSessionId: 1 }));
      store.dispatch(sessionPathUpdated({ sessionId: "source", sessionPath: sourceFile }));
      load(
        1,
        taskPath,
        `${heading}\n- Finding: FIRST_SENTINEL\n\n${heading}\n- Finding: LAST_SELECTED\n- Routed to: E0001/T0123`,
      );
    });
    shell.value.openPiSession.mockImplementation(() => {
      load(
        2,
        "/ws/epics/E0001-harness/T0123-destination",
        `${heading}\n- Finding: DESTINATION_SENTINEL`,
      );
      store.dispatch(userLiveSessionChanged(2));
      return "destination";
    });
    fireEvent.click(screen.getByRole("button", { name: /Friction/ }));
    const buttons = screen.getAllByRole("button", { name: /Propose ticket for friction entry/ });
    expect(buttons[0].getAttribute("aria-label")).toContain("entry 2");
    buttons[0].focus();
    expect(document.activeElement).toBe(buttons[0]);
    // Native buttons synthesize click for Enter/Space; do not add double-dispatch key handlers.
    for (const key of ["Enter", " "]) {
      fireEvent.keyDown(buttons[0], { key });
      fireEvent.keyUp(buttons[0], { key });
      expect(shell.value.openPiSession).not.toHaveBeenCalled();
    }
    fireEvent.click(buttons[0]);
    expect(shell.value.openPiSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    await act(async () => {});
    const options = shell.value.openPiSession.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      showCockpit: true,
      sessionName: "Friction ticket proposal",
      shellContext: null,
    });
    expect(options?.initialPrompt).toContain("LAST_SELECTED");
    expect(options?.initialPrompt).toContain(sourceFile);
    expect(options?.initialPrompt).toContain(`${taskPath}/friction.md`);
    expect(options?.initialPrompt).not.toMatch(
      /FIRST_SENTINEL|DESTINATION_SENTINEL|General metrics:/,
    );
    expect(store.getState().harness.liveCockpitSessionId).toBe(2);
  });

  it("uses refreshed evidence, disables absent launch prerequisites and exposes launch refusal", async () => {
    const { store, load } = setup();
    act(() => load(1, taskPath, finding));
    fireEvent.click(screen.getByRole("button", { name: /Friction/ }));
    let button = screen.getByRole("button", { name: /Propose ticket for friction entry/ });
    expect(button).toHaveProperty("disabled", true);
    expect(button.getAttribute("title")).toContain("source session");
    fireEvent.click(button);
    await act(async () => {});
    expect(shell.value.openPiSession).not.toHaveBeenCalled();
    act(() => {
      store.dispatch(sessionConnecting("source"));
      store.dispatch(piRpcSessionRegistered({ rpcSessionId: "source", cockpitSessionId: 1 }));
      load(1, taskPath, `${finding}\n- Finding: REFRESHED`);
    });
    shell.value.openPiSession.mockReturnValue(null);
    button = screen.getByRole("button", { name: /Propose ticket for friction entry/ });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    await act(async () => {});
    expect(shell.value.openPiSession.mock.calls[0]?.[0]?.initialPrompt).toContain("REFRESHED");
    expect(store.getState().uiPrefs.workspaceError).toContain(
      "Unable to start a friction ticket-proposal",
    );
    expect(shell.value.openPiSession.mock.calls[0]?.[0]?.initialPrompt).toContain(
      "reference not recorded",
    );
  });

  it("refreshes in the background, preserves cached content on read failure, and hides the tab at zero entries", async () => {
    const { store, load, refresh } = setup();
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
    // Zero entries: the tab leaves the rail, the open Friction view falls back to Session
    // and the stored selection is untouched.
    expect(frictionTab()).toBeNull();
    expect(screen.getByRole("button", { name: "Session" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("friction");
    // A new entry brings the tab back, selected again because it is still the stored choice.
    readWorkspaceFileMock.mockResolvedValueOnce(finding);
    await act(async () => {
      await refresh();
    });
    expect(badge()?.textContent).toBe("1");
    expect(frictionTab()?.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows Friction only after entries exist while another tab stays selected", async () => {
    const { load } = setup();
    act(() => load(1, taskPath, "# Friction\n"));
    expect(frictionTab()).toBeNull();
    act(() => load(1, taskPath, finding));
    expect(badge()?.textContent).toBe("1");
    expect(frictionTab()?.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: "Plan" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("does not show Friction before the first artifact read completes or without a file", () => {
    const { store } = setup();
    expect(frictionTab()).toBeNull();
    act(() => store.dispatch(taskRemembered({ sessionId: 1, taskPath })));
    expect(frictionTab()).toBeNull();
  });

  it("keeps the Friction view open while its artifact read is still unknown", () => {
    const { store } = setup();
    act(() => {
      store.dispatch(taskRemembered({ sessionId: 1, taskPath }));
      store.dispatch(cockpitRailPanelSet("friction"));
    });
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("friction");
    expect(frictionTab()?.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("No friction findings")).toBeTruthy();
  });

  it("hides Friction and shows Session when friction.md is absent after the artifacts were read", () => {
    const { store, load } = setup();
    act(() => {
      store.dispatch(cockpitRailPanelSet("friction"));
      load(1, taskPath, null);
    });
    expect(frictionTab()).toBeNull();
    expect(screen.getByRole("button", { name: "Session" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("friction");
  });

  it("isolates counts across live sessions, task replacement, and no live context", async () => {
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
    expect(screen.queryByRole("button", { name: /Friction/ })).toBeNull();
  });
});
