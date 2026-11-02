import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import {
  activityLoaded,
  sessionPathUpdated,
  type PiRpcActivityEntry,
} from "../features/session-interaction/state/piRpcSlice";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import { createTestStore } from "./factories/index";
import { renderWithProviders } from "./test-utils";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

vi.mock("../features/cockpit/hooks/useCockpitAutoSelect", () => ({
  useCockpitAutoSelect: () => null,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

function renderCockpitWithAiActivity(activityLog: PiRpcActivityEntry[]) {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    harness: {
      ...defaults.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1" },
    },
    uiPrefs: {
      ...defaults.uiPrefs,
      cockpitAiSelection: null,
      cockpitAiActivityEnabledCategories: {
        assistant: true,
        thinking: false,
        tool: false,
        operator: false,
      },
    },
    piRpc: {
      sessions: {
        "rpc-1": {
          sessionId: "rpc-1",
          isConnected: true,
          isRunning: false,
          status: "idle",
          activeQuestion: null,
          error: null,
          activityLog,
        },
      },
    },
  });
  return {
    ...renderWithProviders(
      <PiSessionShellContext.Provider
        value={createPiSessionShellMock({ canOpenPiSession: false }).value}
      >
        <TaskCockpitPane />
      </PiSessionShellContext.Provider>,
      { store },
    ),
    store,
  };
}

describe("General exact tool inspection", () => {
  const log: PiRpcActivityEntry[] = [
    {
      type: "tool-use",
      id: "older:call/1",
      name: "bash",
      input: { command: "same command" },
      ts: 1,
    },
    {
      type: "tool-result",
      toolUseId: "older:call/1",
      toolName: "bash",
      content: "older output ".repeat(300),
      isError: true,
      durationMs: 7000,
      ts: 7001,
    },
    {
      type: "tool-use",
      id: "newer:call/2",
      name: "bash",
      input: { command: "same command" },
      ts: 8000,
    },
    {
      type: "tool-result",
      toolUseId: "newer:call/2",
      toolName: "bash",
      content: "newer output",
      isError: false,
      ts: 8001,
    },
  ];

  it.each(["longest-tools", "largest-results", "failed-tools"])(
    "opens the exact %s row, preserves its pin and resumes Latest",
    (widget) => {
      const { store } = renderCockpitWithAiActivity(log);
      fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
      const section = document.querySelector(`.task-cockpit-${widget}-widget`) as HTMLElement;
      const button = within(section).getByRole("button", { name: /Inspect .*bash in AI Trace/ });
      expect(section.querySelector("details, summary, pre")).toBeNull();
      expect(button).toHaveAttribute("type", "button");
      button.focus();
      expect(button).toHaveFocus();
      // Native keyboard activation produces click; synthetic key events must not double-dispatch.
      for (const key of ["Enter", " "]) {
        fireEvent.keyDown(button, { key });
        fireEvent.keyUp(button, { key });
        expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
      }
      fireEvent.click(button.querySelector(".task-cockpit-tool-call-result-preview")!);
      expect(store.getState().uiPrefs.cockpitAiSelection).toEqual({
        sessionId: "rpc-1",
        sessionPath: null,
        itemId: "tool:older:call/1",
      });
      expect(store.getState().uiPrefs.cockpitAiActivityEnabledCategories.tool).toBe(true);
      expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
        "data-ai-item-id",
        "tool:older:call/1",
      );
      const scroller = screen.getByTestId("task-cockpit-tool-call-result-scroll");
      scroller.scrollTop = 75;
      act(() => {
        store.dispatch(
          activityLoaded({
            sessionId: "rpc-1",
            entries: [
              ...log,
              {
                type: "tool-result",
                toolUseId: "older:call/1",
                content: "updated exact output",
                isError: true,
                ts: 9000,
              },
              { type: "tool-use", id: "unrelated", name: "bash", input: {}, ts: 10000 },
            ],
          }),
        );
      });
      expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
        "data-ai-item-id",
        "tool:older:call/1",
      );
      expect(screen.getByText("updated exact output")).toBeTruthy();
      expect(screen.getByTestId("task-cockpit-tool-call-result-scroll")).toBe(scroller);
      expect(scroller.scrollTop).toBe(75);
      fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
      fireEvent.click(screen.getByRole("button", { name: "Debug" }));
      expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
        "data-ai-item-id",
        "tool:older:call/1",
      );
      fireEvent.click(screen.getByRole("button", { name: "Show latest AI message" }));
      expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
        "data-ai-item-id",
        "tool:unrelated",
      );
      expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
    },
  );

  it("shows unavailable rather than substituting an evicted General target", () => {
    const { store } = renderCockpitWithAiActivity(log);
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    fireEvent.click(document.querySelector(".task-cockpit-longest-tools-widget button")!);
    act(() => {
      store.dispatch(activityLoaded({ sessionId: "rpc-1", entries: log.slice(2) }));
    });
    expect(screen.getByText(/Selected activity is unavailable/)).toBeTruthy();
    expect(document.querySelector("[data-ai-item-id]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show latest AI message" }));
    expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:newer:call/2",
    );
  });

  it.each(["rpc-session", "session-path"])(
    "rejects a stale General gesture after a %s change",
    (change) => {
      const { store } = renderCockpitWithAiActivity(log);
      fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
      const oldButton = document.querySelector(".task-cockpit-longest-tools-widget button")!;
      act(() => {
        if (change === "rpc-session") store.dispatch(userLiveSessionChanged(2));
        else store.dispatch(sessionPathUpdated({ sessionId: "rpc-1", sessionPath: "/new.jsonl" }));
        fireEvent.click(oldButton);
      });
      expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
      expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("general");
    },
  );
});

describe("General compact inspection", () => {
  it("opens compacted General largest-result rows in AI Trace without expanding inline", () => {
    const command = "npm run ci:local-full -- --dry-run";
    const outputPreview = "compile output retained after compaction";

    renderCockpitWithAiActivity([
      {
        type: "compact",
        id: "tool-use:old-bash",
        title: "Tool: bash",
        detail: command,
        meta: "input 48 chars",
        originalType: "tool-use",
        ts: 900,
        toolUseId: "old-bash",
        toolName: "bash",
      },
      {
        type: "compact",
        id: "old-bash-result",
        title: "Result: bash",
        detail: outputPreview,
        meta: "compacted",
        originalType: "tool-result",
        ts: 1000,
        toolUseId: "old-bash",
        toolName: "bash",
        exactResultBytes: 4096,
        isError: false,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const largestToolWidget = document.querySelector(".task-cockpit-largest-results-widget");
    expect(largestToolWidget?.textContent).toContain(command);
    expect(largestToolWidget?.textContent).toContain(outputPreview);
    expect(largestToolWidget?.textContent).not.toContain("shell command");
    const row = largestToolWidget?.querySelector(".task-cockpit-tool-call") as HTMLElement;
    expect(row).toBeTruthy();
    expect(row.querySelector("summary, pre")).toBeNull();
    fireEvent.click(row);
    const inspector = document.querySelector(".task-cockpit-ai-tool-call-browser");
    expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:old-bash",
    );
    expect(inspector?.textContent).toContain(command);
    // AI Trace retains its existing compact metadata-first presentation.
    expect(inspector?.textContent).toContain("compacted");
  });
});
