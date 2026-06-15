import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { AiMessagesPickerModal } from "../components/AiMessagesPickerModal";
import { createTestStore } from "./factories/store";
import type { RootState } from "../store/store";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  activityLoaded,
  sessionConnecting,
  type PiRpcActivityEntry,
} from "../store/slices/piRpcSlice";
import {
  userAiMessagesPickerShown,
  userAiMessagesPickerThinkingToggled,
} from "../store/slices/uiPrefsSlice";

function renderPicker(includeThinking = false, entries?: PiRpcActivityEntry[]) {
  const store = createTestStore();
  store.dispatch(sessionConnecting("rpc-1"));
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "rpc-1" }));
  store.dispatch(userLiveSessionChanged(1));
  store.dispatch(
    activityLoaded({
      sessionId: "rpc-1",
      entries: entries ?? [
        { type: "text", delta: "Assistant only message", ts: 1000 },
        { type: "thinking", delta: "Hidden thinking trace", complete: true, ts: 1001 },
      ],
    }),
  );
  store.dispatch(userAiMessagesPickerShown());
  if (includeThinking) store.dispatch(userAiMessagesPickerThinkingToggled());

  const rendered = render(
    <Provider store={store}>
      <AiMessagesPickerModal />
    </Provider>,
  );
  return { store, ...rendered };
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe("AiMessagesPickerModal", () => {
  it("defaults to assistant messages only", () => {
    renderPicker(false);

    expect(screen.getByText("Recent AI messages")).toBeTruthy();
    expect(screen.getByText("Assistant only message")).toBeTruthy();
    expect(screen.queryByText("Hidden thinking trace")).toBeNull();
  });

  it("shows thinking messages when the shortcut toggle is enabled", () => {
    renderPicker(true);

    expect(screen.getByText("Recent AI messages + thinking")).toBeTruthy();
    expect(screen.getByText("Assistant only message")).toBeTruthy();
    expect(screen.getByText("Hidden thinking trace")).toBeTruthy();
  });

  it("hides thinking-only sessions by default and hints at the toggle", () => {
    renderPicker(false, [
      { type: "thinking", delta: "Only thinking trace", complete: true, ts: 1000 },
    ]);

    expect(screen.getByText("Recent AI messages")).toBeTruthy();
    expect(screen.queryByText("Only thinking trace")).toBeNull();
    expect(
      screen.getByText("No assistant messages yet — press ⌘⇧E again to include thinking"),
    ).toBeTruthy();
  });

  it("shows thinking-only sessions when the thinking toggle is enabled", () => {
    renderPicker(true, [
      { type: "thinking", delta: "Only thinking trace", complete: true, ts: 1000 },
    ]);

    expect(screen.getByText("Recent AI messages + thinking")).toBeTruthy();
    expect(screen.getByText("Only thinking trace")).toBeTruthy();
    expect(screen.queryByText("No assistant messages yet")).toBeNull();
  });

  it("filters assistant messages by preview text and reports no matches", () => {
    renderPicker(false, [
      { type: "text", delta: "First assistant answer", ts: 1000 },
      { type: "text", delta: "Second unique response", ts: 1001 },
      { type: "thinking", delta: "Hidden thinking trace", complete: true, ts: 1002 },
    ]);

    const input = screen.getByPlaceholderText("Type to filter messages…");
    fireEvent.change(input, { target: { value: "unique" } });
    expect(screen.getByText("Second unique response")).toBeTruthy();
    expect(screen.queryByText("First assistant answer")).toBeNull();
    expect(screen.queryByText("Hidden thinking trace")).toBeNull();

    fireEvent.change(input, { target: { value: "missing" } });
    expect(screen.getByText("No matching AI messages")).toBeTruthy();
  });

  it("opens clicked and keyboard-selected messages as read-only tabs", async () => {
    const { store } = renderPicker(true, [
      { type: "text", delta: "Assistant click target", ts: 1000 },
      { type: "thinking", delta: "Thinking keyboard target", complete: true, ts: 1001 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: /Assistant click target/ }));

    await waitFor(() => expect(store.getState().uiPrefs.aiMessagesPickerVisible).toBe(false));
    const clickedState = store.getState() as RootState;
    const clickedTab = Object.values(clickedState.tabs.byId).find(
      (tab) => tab.kind === "ai-message" && tab.content === "Assistant click target",
    );
    expect(clickedTab?.isReadOnly).toBe(true);

    store.dispatch(userAiMessagesPickerShown());
    store.dispatch(userAiMessagesPickerThinkingToggled());
    await screen.findByText("Recent AI messages + thinking");
    const input = screen.getByPlaceholderText("Type to filter messages…");
    fireEvent.change(input, { target: { value: "Thinking" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(store.getState().uiPrefs.aiMessagesPickerVisible).toBe(false));
    const keyboardState = store.getState() as RootState;
    const keyboardTab = Object.values(keyboardState.tabs.byId).find(
      (tab) => tab.kind === "ai-message" && tab.content === "Thinking keyboard target",
    );
    expect(keyboardTab?.name).toBe("Thinking message");
  });

  it("dismisses with Escape and backdrop click", async () => {
    const { store, container } = renderPicker(false);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(store.getState().uiPrefs.aiMessagesPickerVisible).toBe(false);

    store.dispatch(userAiMessagesPickerShown());
    await screen.findByText("Recent AI messages");
    fireEvent.click(container.querySelector(".ai-messages-picker-backdrop")!);
    expect(store.getState().uiPrefs.aiMessagesPickerVisible).toBe(false);
  });
});
