import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CockpitSessionTiming } from "../features/cockpit/ui/CockpitSessionTiming";
import { PiHarnessSessionStatusBar } from "../features/session-interaction/ui/PiHarnessStatusBar";
import {
  questionReceived,
  responsePhaseChanged,
  sessionConnected,
  sessionConnecting,
  sessionDisconnected,
  toolUseStarted,
  turnAborted,
  turnIdle,
  turnRunning,
  userInputSent,
} from "../features/session-interaction/state/piRpcSlice";
import { useAppSelector } from "../store/hooks";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";

const sessionId = "shared-timing";
const noop = () => {};

function SessionStatus() {
  const status = useAppSelector((state) => state.piRpc.sessions[sessionId].status);
  return (
    <PiHarnessSessionStatusBar
      sessionId={sessionId}
      status={status}
      currentModel={null}
      currentThinkingLevel={null}
      contextPct={null}
      turnCount={0}
      sessionCost={null}
      isCompacting={false}
      compactionLabel={null}
      onOpenModelPicker={noop}
      onOpenThinkingPicker={noop}
    />
  );
}

function Views({ indicators = false }) {
  return (
    <>
      <div hidden={indicators}>
        <SessionStatus />
      </div>
      {indicators && <CockpitSessionTiming sessionId={sessionId} />}
    </>
  );
}

function observeVisibleTabs() {
  const observers = new Map<Element, IntersectionObserverCallback>();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private node?: Element;
      constructor(private readonly callback: IntersectionObserverCallback) {}
      observe(node: Element) {
        this.node = node;
        observers.set(node, this.callback);
      }
      disconnect() {
        if (this.node) observers.delete(this.node);
      }
    },
  );
  return () =>
    act(() => {
      for (const [node, notify] of observers) {
        notify(
          [{ isIntersecting: !node.closest("[hidden]") } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      }
    });
}

function startTurn() {
  const store = createTestStore();
  store.dispatch(sessionConnecting(sessionId));
  store.dispatch(sessionConnected(sessionId));
  store.dispatch(userInputSent({ sessionId, text: "Run the fixture" }));
  store.dispatch(turnRunning(sessionId));
  store.dispatch(responsePhaseChanged({ sessionId, phase: "started" }));
  return store;
}

const elapsed = () => screen.getByText(/^Elapsed /).textContent?.replace(/^Elapsed /, "");
const total = () => screen.getByText("Total").nextElementSibling?.textContent;
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("samples the same live duration on each tab and catches up on return from a held donut", () => {
  const refreshVisibility = observeVisibleTabs();
  const store = startTurn();
  const view = renderWithProviders(<Views />, { store });
  refreshVisibility();
  expect(elapsed()).toBe("0s");
  advance(10000);
  expect(elapsed()).toBe("10s");
  act(() => store.dispatch(toolUseStarted({ sessionId, id: "tool", name: "bash", input: {} })));
  advance(3000);
  const show = (indicators: boolean) => {
    view.rerender(<Views indicators={indicators} />);
    refreshVisibility();
  };
  show(true);
  const firstTotal = total();
  expect(firstTotal).toBe("13s");
  show(false);
  expect(elapsed()).toBe(firstTotal);
  show(true);
  fireEvent.focus(screen.getByText("Tool execute").parentElement!);
  advance(10000);
  expect(total()).toBe(firstTotal);
  expect(screen.getByRole("tooltip")).toBeVisible();
  show(false);
  expect(elapsed()).toBe("23s");
  advance(10000);
  expect(elapsed()).toBe("33s");
  act(() => store.dispatch(turnIdle(sessionId)));
  const settled = elapsed();
  expect(settled).toBeDefined();
  show(true);
  expect(total()).toBe(settled);
  advance(10000);
  expect(total()).toBe(settled);
});

it.each(["Session", "Indicators"] as const)(
  "%s uses the recorded span after Esc and freezes during operator wait and disconnect",
  (tab) => {
    const store = startTurn();
    advance(1000);
    store.dispatch(toolUseStarted({ sessionId, id: "tool", name: "bash", input: {} }));
    const indicators = tab === "Indicators";
    const displayed = indicators ? total : elapsed;
    renderWithProviders(
      indicators ? <CockpitSessionTiming sessionId={sessionId} /> : <SessionStatus />,
      { store },
    );
    expect(displayed()).toBe("1s");
    advance(9999);
    expect(displayed()).toBe("1s");
    advance(1);
    expect(displayed()).toBe("11s");
    act(() => store.dispatch(turnAborted(sessionId)));
    expect(displayed()).toBe("1s");
    advance(4000);
    act(() => store.dispatch(userInputSent({ sessionId, text: "Recorded before a new turn" })));
    expect(displayed()).toBe("15s");
    advance(10000);
    expect(displayed()).toBe("15s");
    act(() => {
      store.dispatch(turnRunning(sessionId));
      store.dispatch(questionReceived({ sessionId, id: "ask", method: "confirm" }));
    });
    expect(displayed()).toBe("25s");
    advance(10000);
    expect(displayed()).toBe("25s");
    act(() => store.dispatch(sessionDisconnected(sessionId)));
    advance(10000);
    expect(displayed()).toBe("25s");
    expect(vi.getTimerCount()).toBe(0);
  },
);
