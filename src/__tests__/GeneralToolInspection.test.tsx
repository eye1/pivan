import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import {
  activityLoaded,
  clearActivity,
  sessionConnecting,
  sessionPathUpdated,
  type PiRpcActivityEntry,
} from "../features/session-interaction/state/piRpcSlice";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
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
    fireEvent.click(
      within(document.querySelector(".task-cockpit-longest-tools-widget") as HTMLElement).getByRole(
        "button",
        { name: /Inspect .*bash in AI Trace/ },
      ),
    );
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
      const oldButton = within(
        document.querySelector(".task-cockpit-longest-tools-widget") as HTMLElement,
      ).getByRole("button", { name: /Inspect .*bash in AI Trace/ });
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

describe("Nohup metric inspection", () => {
  const calls: PiRpcActivityEntry[] = [
    { type: "tool-use", id: "first", name: "Bash", input: { command: "nohup job" }, ts: 1 },
    { type: "tool-use", id: "recent", name: "bash", input: { command: "nohup job" }, ts: 2 },
    { type: "tool-use", id: "other", name: "bash", input: { command: "echo safe" }, ts: 3 },
  ];
  it("pins only on positive activation and keeps ordinary browsing unfiltered", () => {
    const { store } = renderCockpitWithAiActivity(calls);
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const button = screen.getByRole("button", { name: /Nohup calls: 2/ });
    expect(button).toHaveAttribute("type", "button");
    expect(button.closest("div")?.title).toContain("full history unknown");
    expect(button.closest("div")).not.toHaveAttribute("tabindex");
    button.focus();
    expect(button).toHaveFocus();
    expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
    fireEvent.click(button);
    expect(store.getState().uiPrefs.cockpitAiSelection?.itemId).toBe("tool:recent");
    expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:recent",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next AI message" }));
    expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:other",
    );
    expect(store.getState().harness.liveCockpitSessionId).toBe(1);
  });
  it.each(["rpc-session", "session-path", "history", "clear"])(
    "rejects an obsolete positive gesture after %s",
    (change) => {
      const { store } = renderCockpitWithAiActivity(calls);
      fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
      const oldButton = screen.getByRole("button", { name: /Nohup calls: 2/ });
      act(() => {
        if (change === "rpc-session") store.dispatch(userLiveSessionChanged(2));
        else if (change === "session-path")
          store.dispatch(sessionPathUpdated({ sessionId: "rpc-1", sessionPath: "/new.jsonl" }));
        else if (change === "history")
          store.dispatch(activityLoaded({ sessionId: "rpc-1", entries: calls }));
        else store.dispatch(clearActivity("rpc-1"));
        fireEvent.click(oldButton);
      });
      expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
      expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("general");
      if (change === "clear")
        expect(screen.getByText("Nohup calls").nextElementSibling).toHaveTextContent("0");
      if (change === "rpc-session")
        expect(screen.getByText("Nohup calls").nextElementSibling).toHaveTextContent("—");
    },
  );
  it("switches populated sessions without accumulating or inspecting a foreign call", () => {
    const { store } = renderCockpitWithAiActivity(calls);
    act(() => {
      store.dispatch(sessionConnecting("rpc-2"));
      store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 2, rpcSessionId: "rpc-2" }));
      store.dispatch(
        activityLoaded({
          sessionId: "rpc-2",
          entries: [
            {
              type: "tool-use",
              id: "b-match",
              name: "bash",
              input: { command: "nohup other" },
              ts: 10,
            },
          ],
        }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    expect(screen.getByRole("button", { name: /Nohup calls: 2/ })).toBeInTheDocument();
    act(() => store.dispatch(userLiveSessionChanged(2)));
    fireEvent.click(screen.getByRole("button", { name: /Nohup calls: 1/ }));
    expect(store.getState().uiPrefs.cockpitAiSelection).toEqual({
      sessionId: "rpc-2",
      sessionPath: null,
      itemId: "tool:b-match",
    });
    act(() => store.dispatch(userLiveSessionChanged(1)));
    expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    expect(screen.getByRole("button", { name: /Nohup calls: 2/ })).toBeInTheDocument();
  });
  it("distinguishes available zero from missing inputs and reprojects restored history", () => {
    const { store } = renderCockpitWithAiActivity([]);
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const metric = screen.getByText("Nohup calls").parentElement!;
    expect(metric).toHaveTextContent("Nohup calls0");
    expect(metric.querySelector("button")).toBeNull();
    act(() =>
      store.dispatch(
        activityLoaded({
          sessionId: "rpc-1",
          entries: [
            {
              type: "compact",
              id: "tool-use:legacy",
              title: "Tool: bash",
              toolName: "bash",
              originalType: "tool-use",
              detail: "nohup job",
              ts: 1,
            },
          ],
        }),
      ),
    );
    expect(metric).toHaveTextContent("Nohup calls—");
    expect(metric.title).toContain("some inputs unavailable");
    expect(metric.querySelector("button")).toBeNull();
    act(() => store.dispatch(activityLoaded({ sessionId: "rpc-1", entries: calls })));
    expect(metric).toHaveTextContent("Nohup calls2");
    expect(screen.queryByText("Measurement details")).toBeNull();
  });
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
