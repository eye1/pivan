import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManualPiSessionDialog } from "../components/ManualPiSessionDialog";
import { useCockpitWidgetAnalysisAction } from "../features/cockpit/hooks/useCockpitWidgetAnalysisAction";
import { useCockpitFrictionProposalAction } from "../features/cockpit/hooks/useCockpitFrictionProposalAction";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  sessionConnecting,
  sessionPathUpdated,
  activityLoaded,
} from "../features/session-interaction/state/piRpcSlice";
import {
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { cockpitContentLoaded, taskRemembered } from "../store/slices/sessionsSlice";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";
import { installScrollIntoViewMock, renderWithProviders } from "./test-utils";
vi.mock("../services/piRpc", () => ({ piRpcGetAvailableModelsSnapshot: vi.fn() }));
vi.mock("../services/promptTemplates", async () => {
  const { bundledPrompt } = await import("./fixtures/bundledPrompts");
  return { readBundledPromptTemplate: vi.fn(async (id: string) => bundledPrompt(id as never)) };
});
const taskPath = "/ws/epics/E0005-pivan/T1806-source";
const selected = {
  sourceIndex: 0,
  heading: "2026-11-19 09:00 — Selected",
  body: "- Finding: SENTINEL",
};
beforeEach(() => {
  vi.clearAllMocks();
  installScrollIntoViewMock();
  modelChoices.invalidate();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({
    models: [{ provider: "fixture", id: "chosen", thinkingLevels: ["high"] }],
  });
});
afterEach(cleanup);
function setup(kind: "widget" | "friction") {
  const store = createTestStore();
  store.dispatch(
    workspaceLoaded(makePivanWorkspaceWithTasks([makeTaskSummary({ path: taskPath })])),
  );
  store.dispatch(sessionConnecting("source"));
  store.dispatch(piRpcSessionRegistered({ rpcSessionId: "source", cockpitSessionId: 1 }));
  store.dispatch(userLiveSessionChanged(1));
  store.dispatch(taskRemembered({ sessionId: 1, taskPath }));
  store.dispatch(sessionPathUpdated({ sessionId: "source", sessionPath: "/source.jsonl" }));
  store.dispatch(
    activityLoaded({
      sessionId: "source",
      entries: [
        {
          type: "tool-result",
          toolUseId: "failed",
          toolName: "bash",
          content: "FAILED",
          isError: true,
          ts: 1,
        },
      ],
    }),
  );
  store.dispatch(
    cockpitContentLoaded({
      sessionId: 1,
      checklistPath: `${taskPath}/checklist.md`,
      checklistContent: "# Task",
      tracePath: null,
      traceContent: null,
      planPath: null,
      planContent: null,
      frictionPath: `${taskPath}/friction.md`,
      frictionContent: `### ${selected.heading}\n${selected.body}`,
    }),
  );
  const openPiSession = vi.fn<
    import("../features/session-launch/hooks/usePiSessionShell").PiSessionShellContextValue["openPiSession"]
  >(() => "destination");
  function Surface() {
    const widget = useCockpitWidgetAnalysisAction({ canOpenPiSession: true, openPiSession });
    const friction = useCockpitFrictionProposalAction({ canOpenPiSession: true, openPiSession });
    const action = kind === "widget" ? widget : friction;
    return (
      <>
        <button
          onClick={() =>
            kind === "widget" ? widget.onAnalyze("failedToolCalls") : friction.onPropose(selected)
          }
        >
          Analyze
        </button>
        <button>Destination input</button>
        {action.confirmation && (
          <ManualPiSessionDialog
            key={action.confirmation.requestId}
            {...action.confirmation}
            restoreFocusOnStart
          />
        )}
      </>
    );
  }
  const view = renderWithProviders(<Surface />, { store });
  return { store, openPiSession, unmount: view.unmount };
}
describe.each(["widget", "friction"] as const)("%s connected prelaunch selection", (kind) => {
  it("confirms before template/launch effects and forwards model/thinking once", async () => {
    const { openPiSession } = setup(kind);
    fireEvent.click(screen.getByText("Analyze"));
    expect(readBundledPromptTemplate).not.toHaveBeenCalled();
    expect(openPiSession).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").parentElement?.parentElement).toBe(document.body);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Choose model override" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    fireEvent.click(screen.getByText("fixture/chosen"));
    fireEvent.click(screen.getByRole("button", { name: "Choose thinking override" }));
    fireEvent.click(screen.getByText("high"));
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    await waitFor(() => expect(openPiSession).toHaveBeenCalledTimes(1));
    expect(openPiSession.mock.calls[0][0]).toMatchObject({
      backgroundStartLabel:
        kind === "widget"
          ? "Starting analysis: failed tool calls"
          : "Starting Friction ticket proposal",
      shellContext: null,
      overrides: { model: { provider: "fixture", id: "chosen" }, thinkingLevel: "high" },
    });
  });
  it("does not steal destination focus when Start closes the confirmation", async () => {
    const { openPiSession } = setup(kind);
    openPiSession.mockImplementation(() => {
      screen.getByText("Destination input").focus();
      return "destination";
    });
    screen.getByText("Analyze").focus();
    fireEvent.click(screen.getByText("Analyze"));
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Destination input")).toHaveFocus();
  });
  it("cancel/Escape has zero effects, restores focus and reopens with defaults", async () => {
    const { openPiSession } = setup(kind);
    const opener = screen.getByText("Analyze");
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
    expect(readBundledPromptTemplate).not.toHaveBeenCalled();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(openPiSession).toHaveBeenCalledTimes(1);
    expect(openPiSession.mock.calls[0][0]).toMatchObject({ overrides: undefined });
    expect(opener).toHaveFocus();
  });
  it.each(["cancel", "unmount", "stale", "duplicate"] as const)(
    "handles %s while template IO is pending without reviving intent",
    async (change) => {
      const { store, openPiSession, unmount } = setup(kind);
      const template = await readBundledPromptTemplate(
        kind === "widget" ? "cockpit-widget-analysis" : "cockpit-friction-proposal",
      );
      let resolve!: (value: typeof template) => void;
      vi.mocked(readBundledPromptTemplate).mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      );
      fireEvent.click(screen.getByText("Analyze"));
      const start = screen.getByRole("button", { name: "Start session" });
      fireEvent.click(start);
      fireEvent.click(start);
      expect(openPiSession).not.toHaveBeenCalled();
      if (change === "cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      if (change === "unmount") unmount();
      if (change === "stale")
        act(() =>
          store.dispatch(
            sessionPathUpdated({ sessionId: "source", sessionPath: "/changed.jsonl" }),
          ),
        );
      await act(async () => {
        resolve(template);
      });
      if (change === "duplicate") expect(openPiSession).toHaveBeenCalledTimes(1);
      else expect(openPiSession).not.toHaveBeenCalled();
      if (change === "stale")
        expect(screen.getByRole("alert")).toHaveTextContent(/context changed/);
    },
  );
  it("rejects an unregistered origin while confirmation is open with visible recovery", async () => {
    const { store, openPiSession } = setup(kind);
    fireEvent.click(screen.getByText("Analyze"));
    act(() => store.dispatch(piRpcSessionUnregistered(1)));
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/context changed/));
    expect(openPiSession).not.toHaveBeenCalled();
  });
});
