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

function Views({ session = true, indicators = false }) {
  return (
    <>
      {session && <SessionStatus />}
      {indicators && <CockpitSessionTiming sessionId={sessionId} />}
    </>
  );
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
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("uses one sample when Session opens first and Indicators joins a silent tool later", () => {
  const store = startTurn();
  const view = renderWithProviders(<Views />, { store });
  expect(elapsed()).toBe("0s");
  advance(10000);
  expect(elapsed()).toBe("10s");
  act(() => store.dispatch(toolUseStarted({ sessionId, id: "tool", name: "bash", input: {} })));
  advance(3000);
  view.rerender(<Views indicators />);
  expect(elapsed()).toBe("13s");
  expect(total()).toBe(elapsed());
  expect(vi.getTimerCount()).toBe(1);
  fireEvent.focus(screen.getByText("Tool execute").parentElement!);
  advance(10000);
  expect(elapsed()).toBe("23s");
  expect(total()).toBe(elapsed());
  expect(screen.getByRole("tooltip")).toHaveTextContent("13s");
  view.rerender(<Views />);
  advance(10000);
  expect(elapsed()).toBe("33s");
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("uses the recorded span immediately after Esc and freezes during operator wait and disconnect", () => {
  const store = startTurn();
  advance(1000);
  store.dispatch(toolUseStarted({ sessionId, id: "tool", name: "bash", input: {} }));
  renderWithProviders(<Views indicators />, { store });
  advance(10000);
  expect(total()).toBe("11s");
  act(() => store.dispatch(turnAborted(sessionId)));
  expect(elapsed()).toBe("1s");
  expect(total()).toBe(elapsed());
  advance(4000);
  act(() => store.dispatch(userInputSent({ sessionId, text: "Recorded before a new turn" })));
  expect(elapsed()).toBe("15s");
  expect(total()).toBe(elapsed());
  advance(10000);
  expect(total()).toBe("15s");
  act(() => {
    store.dispatch(turnRunning(sessionId));
    store.dispatch(questionReceived({ sessionId, id: "ask", method: "confirm" }));
  });
  expect(total()).toBe("25s");
  expect(total()).toBe(elapsed());
  advance(10000);
  expect(elapsed()).toBe("25s");
  act(() => store.dispatch(sessionDisconnected(sessionId)));
  expect(total()).toBe(elapsed());
  advance(10000);
  expect(total()).toBe("25s");
  expect(vi.getTimerCount()).toBe(0);
});
