import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { createTestStore } from "./factories/store";
import {
  activityLoaded,
  clearActivity,
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  sessionPathUpdated,
  sessionRemoved,
  toolCallUpdate,
  toolOutputUpdated,
  toolUseStarted,
  toolUseEnded,
  statusReceived,
  compactionStarted,
  compactionEnded,
  turnAborted,
  turnIdle,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiToolExecutionForSession } from "../features/session-interaction/state/piRpcSelectors";
import { ResponseMeasurementIndicators } from "../features/session-interaction/ui/ResponseMeasurementIndicators";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.setSystemTime(100_000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup() {
  const store = createTestStore();
  for (const sid of ["a", "b"]) {
    store.dispatch(sessionConnecting(sid));
    store.dispatch(sessionConnected(sid));
    store.dispatch(turnRunning(sid));
  }
  const start = (id: string, sessionId = "a") =>
    store.dispatch(toolUseStarted({ sessionId, id, name: "bash", input: {} }));
  const end = (id: string, isError = false) =>
    store.dispatch(toolUseEnded({ sessionId: "a", toolUseId: id, content: "result", isError }));
  const selected = (sid = "a") => selectPiToolExecutionForSession(store.getState(), sid);
  return { store, start, end, selected };
}

describe("confirmed live execution facts", () => {
  it("excludes preparation and output-only receipts, retains the first confirmed receipt independently of transcript", () => {
    const { store, start, selected } = setup();
    store.dispatch(toolCallUpdate({ sessionId: "a", id: "one", name: "bash", input: "{}" }));
    vi.setSystemTime(727_000);
    expect(selected()).toBeNull();
    store.dispatch(toolOutputUpdated({ sessionId: "a", toolUseId: "unknown", content: "partial" }));
    expect(selected()).toBeNull();
    start("one");
    expect(selected()).toEqual({ toolId: "one", name: "bash", startedAt: 727_000 });
    vi.setSystemTime(800_000);
    start("one");
    store.dispatch(toolOutputUpdated({ sessionId: "a", toolUseId: "one", content: "partial" }));
    store.dispatch(clearActivity("a"));
    store.dispatch(activityLoaded({ sessionId: "a", entries: [] }));
    expect(selected()?.startedAt).toBe(727_000);
    expect(selected("b")).toBeNull();
    expect(selectPiToolExecutionForSession(store.getState(), null)).toBeNull();
  });
  it("retains execution facts across compaction and feed retention, but never seeds them from historical rows", () => {
    const { store, start, selected } = setup();
    store.dispatch(
      activityLoaded({
        sessionId: "a",
        entries: [
          { type: "tool-use", id: "history", name: "bash", input: {}, ts: 1, startedAt: 1 },
        ],
      }),
    );
    expect(selected()).toBeNull();
    start("one");
    store.dispatch(compactionStarted({ sessionId: "a", reason: "manual" }));
    store.dispatch(compactionEnded({ sessionId: "a", reason: "manual" }));
    for (let i = 0; i < 1100; i++)
      store.dispatch(statusReceived({ sessionId: "a", status: `bounded ${i}` }));
    expect(selected()?.startedAt).toBe(100_000);
  });
  it.each([false, true])(
    "switches/hides exact concurrent tools and rejects late events (error=%s)",
    (error) => {
      const { store, start, end, selected } = setup();
      start("old");
      vi.setSystemTime(120_000);
      start("new");
      start("foreign", "b");
      end("unmatched");
      expect(selected()?.toolId).toBe("old");
      end("old", error);
      expect(selected()).toEqual({ toolId: "new", name: "bash", startedAt: 120_000 });
      start("old");
      store.dispatch(toolOutputUpdated({ sessionId: "a", toolUseId: "old", content: "late" }));
      expect(selected()?.toolId).toBe("new");
      end("new");
      expect(selected()).toBeNull();
      expect(selected("b")?.toolId).toBe("foreign");
      start("unmatched");
      expect(selected()).toBeNull();
    },
  );
  it("retains oldest when newer completes first, breaks ties by ID and ignores invalid starts", () => {
    const { start, end, selected } = setup();
    start("z");
    start("a");
    expect(selected()?.toolId).toBe("a");
    vi.setSystemTime(200_000);
    start("new");
    end("new");
    expect(selected()?.startedAt).toBe(100_000);
    end("a");
    expect(selected()?.toolId).toBe("z");
    vi.spyOn(Date, "now").mockReturnValue(Number.NaN);
    start("invalid");
    end("z");
    expect(selected()).toBeNull();
  });
  it.each([turnIdle, turnAborted, sessionDisconnected, sessionConnecting, sessionRemoved])(
    "cleans terminal/reconnect lifetime %s",
    (terminal) => {
      const { store, start, selected } = setup();
      start("one");
      store.dispatch(terminal("a"));
      expect(selected()).toBeNull();
    },
  );
  it("cleans errors, identity replacement and new runs without reconstructing history", () => {
    const { store, start, selected } = setup();
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/first" }));
    start("one");
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/second" }));
    expect(selected()).toBeNull();
    start("two");
    store.dispatch(sessionError({ sessionId: "a", message: "failed" }));
    expect(selected()).toBeNull();
    store.dispatch(turnRunning("a"));
    expect(selected()).toBeNull();
  });
});

describe("shared presentation-only execution clock", () => {
  it("renders without model observations, ticks beyond 627s, switches, clamps, hides and remounts", () => {
    const execution = { toolId: "one", name: "bash", startedAt: 100_000 };
    const { rerender, unmount } = render(<ResponseMeasurementIndicators execution={execution} />);
    expect(screen.getByText("Executing 0s")).toHaveAttribute(
      "title",
      expect.stringContaining("longest-running"),
    );
    act(() => vi.advanceTimersByTime(627_000));
    expect(screen.getByText("Executing 627s")).toBeTruthy();
    rerender(
      <ResponseMeasurementIndicators
        execution={{ ...execution, toolId: "two", startedAt: 720_000 }}
      />,
    );
    expect(screen.getByText("Executing 7s")).toBeTruthy();
    rerender(<ResponseMeasurementIndicators execution={{ ...execution, startedAt: 900_000 }} />);
    expect(screen.getByText("Executing 0s")).toBeTruthy();
    rerender(<ResponseMeasurementIndicators execution={null} />);
    expect(screen.queryByText(/Executing/)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    unmount();
    render(<ResponseMeasurementIndicators execution={execution} />);
    expect(screen.getByText("Executing 627s")).toBeTruthy();
  });
  it("stops blurred, hidden, and off-screen clocks, catches up, and cleans up", () => {
    let intersection: IntersectionObserverCallback = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          intersection = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const view = render(
      <ResponseMeasurementIndicators
        execution={{ toolId: "one", name: "bash", startedAt: 100_000 }}
      />,
    );
    expect(vi.getTimerCount()).toBe(0);
    act(() =>
      intersection(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(vi.getTimerCount()).toBe(1);
    vi.mocked(document.hasFocus).mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("blur")));
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText("Executing 0s")).toBeTruthy();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    vi.mocked(document.hasFocus).mockReturnValue(true);
    act(() => window.dispatchEvent(new Event("focus")));
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(2000));
    hidden.mockReturnValue(false);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(vi.getTimerCount()).toBe(1);
    expect(screen.getByText("Executing 5s")).toBeTruthy();
    act(() =>
      intersection(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
