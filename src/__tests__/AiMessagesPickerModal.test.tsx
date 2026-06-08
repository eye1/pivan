import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { AiMessagesPickerModal } from "../components/AiMessagesPickerModal";
import { createTestStore } from "./factories/store";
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

  render(
    <Provider store={store}>
      <AiMessagesPickerModal />
    </Provider>,
  );
  return store;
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
});
