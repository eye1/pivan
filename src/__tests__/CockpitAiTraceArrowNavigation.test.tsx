import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { piRpcHydrateActivityEntry, piRpcLoadSessionActivity } from "../services/piRpc";
import { createTestStore } from "./factories/index";
import { renderWithProviders } from "./test-utils";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

vi.mock("../features/cockpit/hooks/useCockpitAutoSelect", () => ({
  useCockpitAutoSelect: () => null,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));
vi.mock("../services/piRpc", async (original) => ({
  ...(await original<typeof import("../services/piRpc")>()),
  piRpcLoadSessionActivity: vi.fn(),
  piRpcHydrateActivityEntry: vi.fn(),
}));

/** Renders the real cockpit Debug browser so keyboard and button paths share one hook. */
function renderDebugWithActivity(activityLog: unknown[]) {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    ...defaults,
    harness: {
      ...defaults.harness,
      sessionStatuses: {},
      sessionActivity: {},
      liveCockpitSessionId: 1,
      piRpcSessionIds: [],
      piRpcSessionIdByCockpitId: { 1: "rpc-1" },
    },
    sessions: {
      ...defaults.sessions,
      byId: { "1": { taskPath: null, cockpitDiffSelection: null } as never },
    },
    piRpc: {
      ...defaults.piRpc,
      sessions: {
        "rpc-1": {
          sessionId: "rpc-1",
          isConnected: true,
          isRunning: false,
          status: "idle",
          activeQuestion: null,
          error: null,
          activityLog,
        } as never,
      },
    },
  });
  const view = renderWithProviders(
    <PiSessionShellContext.Provider value={createPiSessionShellMock() as never}>
      <TaskCockpitPane />
    </PiSessionShellContext.Provider>,
    { store },
  );
  fireEvent.click(screen.getByRole("button", { name: "Debug" }));
  return view;
}

describe("Debug AI Trace Left/Right browsing", () => {
  beforeEach(() => {
    vi.mocked(piRpcLoadSessionActivity).mockReset();
    vi.mocked(piRpcHydrateActivityEntry).mockReset();
  });

  it("Left and Right browse the same enabled filtered list as Previous and Next, with identical boundaries", () => {
    renderDebugWithActivity([
      { type: "text", delta: "Oldest assistant answer", ts: 1000 },
      { type: "thinking", delta: "Hidden thinking", complete: true, ts: 1500 },
      { type: "text", delta: "Middle assistant answer", ts: 2000 },
      { type: "text", delta: "Newest assistant answer", ts: 3000 },
    ]);

    expect(screen.getByText(/Newest assistant answer/)).toBeTruthy();
    expect(screen.getByText("Message 1 of 3")).toBeTruthy();

    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(screen.getByText(/Middle assistant answer/)).toBeTruthy();
    expect(screen.getByText("Message 2 of 3")).toBeTruthy();

    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(screen.getByText(/Oldest assistant answer/)).toBeTruthy();
    expect(screen.getByText("Message 3 of 3")).toBeTruthy();
    // Oldest boundary: Left is a no-op, like the disabled Previous button.
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(screen.getByText(/Oldest assistant answer/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Previous AI message" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByText(/Middle assistant answer/)).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByText(/Newest assistant answer/)).toBeTruthy();
    expect(screen.getByText("Pinned to latest")).toBeTruthy();
    // Newest boundary: Right is a no-op, and Latest stays disabled when pinned.
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByText(/Newest assistant answer/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Show latest AI message" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("keeps Left and Right active while a Previous or Next button holds focus", () => {
    renderDebugWithActivity([
      { type: "text", delta: "Oldest assistant answer", ts: 1000 },
      { type: "text", delta: "Middle assistant answer", ts: 2000 },
      { type: "text", delta: "Newest assistant answer", ts: 3000 },
    ]);

    const previous = screen.getByRole("button", { name: "Previous AI message" });
    previous.focus();
    fireEvent.keyDown(previous, { key: "ArrowLeft" });
    expect(screen.getByText(/Middle assistant answer/)).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? previous, { key: "ArrowRight" });
    expect(screen.getByText(/Newest assistant answer/)).toBeTruthy();
  });

  it("ignores Left and Right while a text field, modified chord or non-Debug tab owns the keyboard", () => {
    renderDebugWithActivity([
      { type: "text", delta: "Older assistant answer", ts: 1000 },
      { type: "text", delta: "Newer assistant answer", ts: 2000 },
    ]);

    const input = document.createElement("input");
    input.type = "text";
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    expect(screen.getByText(/Newer assistant answer/)).toBeTruthy();
    input.remove();

    fireEvent.keyDown(document.body, { key: "ArrowLeft", altKey: true });
    fireEvent.keyDown(document.body, { key: "ArrowLeft", metaKey: true });
    expect(screen.getByText(/Newer assistant answer/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    expect(screen.queryByText("AI Trace")).toBeNull();
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    expect(screen.getByText(/Newer assistant answer/)).toBeTruthy();
  });
});
