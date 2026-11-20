import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { CockpitAiTracePane } from "../features/cockpit/ui/CockpitAiTracePane";
import { ToolRouteIndicator, type ToolRouteStatus } from "../components/ToolRouteIndicator";
import { useCockpitAiMessageBrowser } from "../features/cockpit/hooks/useCockpitAiMessageBrowser";
import { deriveAiSessionContext } from "../shared/aiSessionContext";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  cockpitAiActivityCategoryEnabledSet,
  cockpitAiToolGroupEnabledSet,
  cockpitAiMessageInspected,
} from "../store/slices/uiPrefsSlice";
import {
  sessionConnecting,
  sessionPathUpdated,
  type PiRpcActivityEntry,
} from "../features/session-interaction/state/piRpcSlice";
import { inspectCockpitAiTool } from "../store/thunks/cockpitAiInspectionThunks";
import { activityLoaded } from "../features/session-interaction/state/piRpcSlice";
import { createTestStore } from "./factories/index";
import { renderWithProviders } from "./test-utils";

const useEntry = (id: string, ts = 1): PiRpcActivityEntry => ({
  type: "tool-use",
  id,
  name: "bash",
  input: { command: "same command" },
  ts,
});
const resultEntry = (id: string, ts = 2): Extract<PiRpcActivityEntry, { type: "tool-result" }> => ({
  type: "tool-result",
  toolUseId: id,
  toolName: "bash",
  content: `result ${id}`,
  isError: false,
  ts,
});

function Browser({ log, sessionId = "s1" }: { log: PiRpcActivityEntry[]; sessionId?: string }) {
  const dispatch = useAppDispatch();
  const enabledCategories = useAppSelector(
    (state) => state.uiPrefs.cockpitAiActivityEnabledCategories,
  );
  const enabledToolGroups = useAppSelector((state) => state.uiPrefs.cockpitAiToolGroups);
  const browser = useCockpitAiMessageBrowser({
    sessionId,
    aiSessionContext: deriveAiSessionContext(log),
    piRpcActivityLog: log,
    isLivePiRpcRunning: true,
    enabledCategories,
    onEnabledCategoryChange: (category, enabled) =>
      dispatch(cockpitAiActivityCategoryEnabledSet({ category, enabled })),
    enabledToolGroups,
    onToolGroupChange: (group, enabled) =>
      dispatch(cockpitAiToolGroupEnabledSet({ group, enabled })),
  });
  return (
    <CockpitAiTracePane
      {...browser}
      isLivePiRpcRunning
      piRpcActivityLog={log}
      onHydrateCompactEntry={() => {}}
      onOpenMarkdownLink={() => {}}
    />
  );
}

function seedLog(store: ReturnType<typeof createTestStore>, log: PiRpcActivityEntry[]) {
  act(() => {
    store.dispatch(sessionConnecting("s1"));
    store.dispatch(activityLoaded({ sessionId: "s1", entries: log }));
  });
}

function inspect(store: ReturnType<typeof createTestStore>, toolId: string) {
  act(() => {
    store.dispatch(inspectCockpitAiTool({ sessionId: "s1", sessionPath: null, toolId }));
  });
}

describe("Session tool inspection", () => {
  it("browses operator-only and mixed activity with one pin, stable compact selection and explicit Latest/filter reset", () => {
    const store = createTestStore();
    const log: PiRpcActivityEntry[] = [
      {
        type: "initial-prompt",
        source: "kanban-dispatcher",
        traceId: "initial",
        text: "Initial operator prompt",
        ts: 1,
      },
      { type: "thinking", traceId: "reason", delta: "adjacent reasoning", complete: true, ts: 2 },
      { type: "text", traceId: "answer", delta: "adjacent answer", ts: 3 },
      { type: "user-input", traceId: "follow-up", text: "Follow-up operator prompt", ts: 4 },
    ];
    const view = renderWithProviders(<Browser log={log} />, { store });
    expect(screen.getByRole("checkbox", { name: "Operator messages 2" })).not.toBeChecked();
    expect(screen.getByText("adjacent answer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Operator messages 2" }));
    expect(screen.getByText("Follow-up operator prompt")).toBeInTheDocument();
    expect(screen.getByText("Message 1 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Assistant 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous AI message" }));
    expect(screen.getByText("Initial operator prompt")).toBeInTheDocument();
    expect(screen.getByText("Message 2 of 2")).toBeInTheDocument();
    const pin = store.getState().uiPrefs.cockpitAiSelection;
    const updated: PiRpcActivityEntry[] = [
      {
        type: "compact",
        originalType: "initial-prompt",
        traceId: "initial",
        id: "initial-summary",
        title: "Initial prompt",
        detail: "Retained initial operator summary",
        ts: 1,
      },
      ...log.slice(1),
      { type: "user-input", traceId: "newest", text: "Newest operator prompt", ts: 5 },
    ];
    view.rerender(<Browser log={updated} />);
    expect(store.getState().uiPrefs.cockpitAiSelection).toEqual(pin);
    expect(screen.getByText("Retained initial operator summary")).toBeInTheDocument();
    expect(screen.getByText("Message 3 of 3")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
    expect(screen.queryByText("Live preview")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next AI message" }));
    expect(screen.getByText("Follow-up operator prompt")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show latest AI message" }));
    expect(screen.getByText("Newest operator prompt")).toBeInTheDocument();
    expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous AI message" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Thinking 1" }));
    expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
    expect(screen.getByText("Message 1 of 4")).toBeInTheDocument();
    view.rerender(<Browser log={updated} sessionId="foreign" />);
    fireEvent.click(screen.getByRole("button", { name: "Previous AI message" }));
    view.rerender(<Browser log={updated} />);
    expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument();
  });

  it.each(["text", "thinking"] as const)(
    "pins exact %s through stream updates and rejects missing/foreign targets",
    (type) => {
      const store = createTestStore();
      const category = type === "text" ? "assistant" : "thinking";
      const log: PiRpcActivityEntry[] = [
        { type, traceId: "exact", delta: "same", ts: 1 },
        { type, traceId: "other", delta: "same", ts: 1 },
      ];
      const view = renderWithProviders(<Browser log={log} />, { store });
      act(() => {
        store.dispatch(
          cockpitAiMessageInspected({
            sessionId: "s1",
            sessionPath: null,
            itemId: `${category}:exact`,
            category,
          }),
        );
      });
      expect(view.container.querySelector("[data-ai-item-id]")).toHaveAttribute(
        "data-ai-item-id",
        `${category}:exact`,
      );
      const updated: PiRpcActivityEntry[] = [
        { type, traceId: "exact", delta: "updated exact", ts: 1 },
        log[1],
        { type: "text", traceId: "newest", delta: "unrelated newest", ts: 2 },
      ];
      view.rerender(<Browser log={updated} />);
      expect(screen.getByText("updated exact")).toBeInTheDocument();
      view.rerender(<Browser log={updated} sessionId="foreign" />);
      expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument();
      view.rerender(<Browser log={updated.slice(1)} />);
      expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Show latest AI message" }));
      expect(screen.getByText("unrelated newest")).toBeInTheDocument();
    },
  );
  it.each<ToolRouteStatus>(["streaming", "running", "done", "error"])(
    "makes %s a native focusable button without disclosure activation",
    (status) => {
      const onInspect = vi.fn();
      const onSummary = vi.fn();
      renderWithProviders(
        <details open>
          <summary onClick={onSummary}>
            Tool
            <ToolRouteIndicator status={status} onInspect={onInspect} />
          </summary>
          Body
        </details>,
      );
      const button = screen.getByRole("button", { name: /Inspect tool call in AI Trace/ });
      expect(button).toHaveAttribute("type", "button");
      button.focus();
      expect(button).toHaveFocus();
      // Native buttons provide Enter/Space activation; no custom key handler can double-dispatch.
      for (const key of ["Enter", " "]) {
        fireEvent.keyDown(button, { key });
        fireEvent.keyUp(button, { key });
      }
      expect(onInspect).not.toHaveBeenCalled();
      fireEvent.click(button);
      expect(onInspect).toHaveBeenCalledTimes(1);
      expect(onSummary).not.toHaveBeenCalled();
      expect(button.closest("details")).toHaveAttribute("open");
    },
  );

  it("keeps indicator-only reuse noninteractive", () => {
    renderWithProviders(<ToolRouteIndicator status="done" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByLabelText("Tool route: completed successfully").tagName).toBe("SPAN");
  });

  it("forwards exact IDs through paired, fallback, pending, streaming, output and hydrated rows", () => {
    const onInspectTool = vi.fn();
    const log: PiRpcActivityEntry[] = [
      useEntry("paired"),
      resultEntry("paired"),
      resultEntry("fallback", 3),
      useEntry("pending", 4),
      { type: "tool-call-streaming", id: "stream", name: "bash", partialArgs: "{}", ts: 5 },
      {
        type: "tool-output-streaming",
        toolUseId: "output",
        toolName: "bash",
        content: "live",
        ts: 6,
      },
      {
        type: "compact",
        id: "tool-result:hydrated",
        toolUseId: "hydrated",
        originalType: "tool-result",
        title: "Result",
        hydratedEntry: resultEntry("hydrated", 7),
        ts: 7,
      },
    ];
    renderWithProviders(<ActivityFeed activityLog={log} isRunning onInspectTool={onInspectTool} />);
    const buttons = screen.getAllByRole("button", { name: /Inspect tool call in AI Trace/ });
    expect(buttons).toHaveLength(6);
    buttons.forEach((button) => fireEvent.click(button));
    expect(onInspectTool.mock.calls.map(([id]) => id)).toEqual([
      "paired",
      "fallback",
      "pending",
      "stream",
      "output",
      "hydrated",
    ]);
  });

  it("atomically enables only the inspected tool's type and pins newest through updates, remount and Latest", () => {
    const store = createTestStore();
    store.dispatch(cockpitAiActivityCategoryEnabledSet({ category: "thinking", enabled: true }));
    const log = [useEntry("older"), resultEntry("older"), useEntry("newest", 3)];
    seedLog(store, log);
    const view = renderWithProviders(<Browser log={log} />, { store });
    inspect(store, "newest");
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("ai");
    expect(store.getState().uiPrefs.cockpitAiActivityEnabledCategories).toEqual({
      assistant: true,
      thinking: true,
      operator: false,
    });
    expect(store.getState().uiPrefs.cockpitAiToolGroups).toEqual({
      read: false,
      write: false,
      other: true,
    });
    expect(view.container.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:newest",
    );
    const scroller = screen.getByTestId("task-cockpit-tool-call-result-scroll");
    scroller.scrollTop = 120;
    const updated = [...log, resultEntry("newest", 4), useEntry("unrelated", 5)];
    view.rerender(<Browser log={updated} />);
    expect(screen.getByText("result newest")).toBeInTheDocument();
    expect(screen.getByTestId("task-cockpit-tool-call-result-scroll")).toBe(scroller);
    expect(scroller.scrollTop).toBe(120);
    view.unmount();
    const remount = renderWithProviders(<Browser log={updated} />, { store });
    expect(remount.container.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:newest",
    );
    fireEvent.click(screen.getByRole("button", { name: "Show latest AI message" }));
    expect(remount.container.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:unrelated",
    );
    expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
  });

  it("does not substitute missing, filtered or cross-session targets and recovers via Latest", () => {
    const store = createTestStore();
    const log = [useEntry("same"), resultEntry("same")];
    seedLog(store, log);
    const view = renderWithProviders(<Browser log={log} />, { store });
    inspect(store, "absent");
    expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument();
    inspect(store, "same");
    view.rerender(<Browser log={log} sessionId="s2" />);
    expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument();
    view.rerender(<Browser log={log} />);
    act(() => {
      store.dispatch(sessionConnecting("s1"));
      store.dispatch(sessionPathUpdated({ sessionId: "s1", sessionPath: "/new-session.jsonl" }));
    });
    expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show latest AI message" }));
    expect(screen.getByText("result same")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /Other tools/ }));
    expect(store.getState().uiPrefs.cockpitAiSelection).toBeNull();
  });

  it("filters tool types independently, recovers from no matches and reveals an excluded type on inspection", () => {
    const store = createTestStore();
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "r", name: "read", input: { path: "/r" }, ts: 1 },
      { type: "tool-use", id: "w", name: "edit", input: { path: "/w" }, ts: 2 },
      { type: "tool-use", id: "b", name: "bash", input: { command: "ls" }, ts: 3 },
    ];
    seedLog(store, log);
    const view = renderWithProviders(<Browser log={log} />, { store });
    const pinned = () => view.container.querySelector("[data-ai-item-id]");
    // Default: Assistant only; tool types are off, there is no Tool Calls checkbox.
    expect(screen.queryByRole("checkbox", { name: /Tool Calls/ })).not.toBeInTheDocument();
    for (const name of ["Read 1", "Write/Edit 1", "Other tools 1"]) {
      expect(screen.getByRole("checkbox", { name })).not.toBeChecked();
    }
    expect(screen.getByText(/No activity captured/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Write/Edit 1" }));
    expect(screen.getByText("Activity 1 of 1")).toBeInTheDocument();
    expect(pinned()).toHaveAttribute("data-ai-item-id", "tool:w");
    fireEvent.click(screen.getByRole("checkbox", { name: "Other tools 1" }));
    expect(screen.getByText("Activity 1 of 2")).toBeInTheDocument();
    expect(pinned()).toHaveAttribute("data-ai-item-id", "tool:b");
    fireEvent.click(screen.getByRole("checkbox", { name: "Read 1" }));
    expect(screen.getByText("Activity 1 of 3")).toBeInTheDocument();
    // Turn them off again: the last filter cannot be removed, the view stays usable.
    fireEvent.click(screen.getByRole("checkbox", { name: "Read 1" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Other tools 1" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Write/Edit 1" }));
    expect(screen.getByRole("checkbox", { name: "Write/Edit 1" })).not.toBeChecked();
    expect(screen.getByText(/No activity captured/)).toBeInTheDocument();
    // Explicit Session inspection enables only the inspected call's type.
    inspect(store, "b");
    expect(screen.getByRole("checkbox", { name: "Other tools 1" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Read 1" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Write/Edit 1" })).not.toBeChecked();
    expect(pinned()).toHaveAttribute("data-ai-item-id", "tool:b");
  });

  it("preserves one identity across argument stream, execution, live output, error and compaction", () => {
    const store = createTestStore();
    const stream: PiRpcActivityEntry = {
      type: "tool-call-streaming",
      id: "call",
      name: "bash",
      partialArgs: "{}",
      ts: 1,
    };
    const output: PiRpcActivityEntry = {
      type: "tool-output-streaming",
      toolUseId: "call",
      toolName: "bash",
      content: "partial output",
      ts: 2,
    };
    const error: PiRpcActivityEntry = {
      ...resultEntry("call"),
      type: "tool-result",
      toolUseId: "call",
      content: "failed",
      isError: true,
      ts: 3,
    };
    const compact: PiRpcActivityEntry = {
      type: "compact",
      id: "tool-result:call",
      originalType: "tool-result",
      title: "Result: bash",
      isError: true,
      ts: 3,
    };
    seedLog(store, [stream]);
    const view = renderWithProviders(<Browser log={[stream]} />, { store });
    inspect(store, "call");
    for (const log of [
      [stream],
      [useEntry("call"), output],
      [useEntry("call"), error],
      [compact],
      [{ ...compact, hydratedEntry: error }],
    ]) {
      view.rerender(<Browser log={log} />);
      expect(view.container.querySelector("[data-ai-item-id]")).toHaveAttribute(
        "data-ai-item-id",
        "tool:call",
      );
    }
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(deriveAiActivityBrowser([output]).toolCalls[0].id).toBe("tool:call");
    expect(
      deriveAiActivityBrowser([useEntry("one"), useEntry("two")]).toolCalls.map((item) => item.id),
    ).toEqual(["tool:one", "tool:two"]);
  });
});
