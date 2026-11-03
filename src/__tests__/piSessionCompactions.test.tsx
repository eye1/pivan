import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { normalizeSessionCompactionCount } from "../shared/piSessionStatus";
import { createTestStore } from "./factories/store";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionPathUpdated,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionCompactionCountReceived,
  clearActivity,
  activityLoaded,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiSessionStatusSnapshotForSession } from "../features/session-interaction/state/piRpcSelectors";

afterEach(cleanup);

it.each([undefined, null, "1", -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
  "rejects invalid compaction count %s",
  (value) => {
    expect(normalizeSessionCompactionCount(value)).toBeNull();
  },
);
it.each([0, 1, 12, Number.MAX_SAFE_INTEGER])("preserves safe saved total %s", (value) => {
  expect(normalizeSessionCompactionCount(value)).toBe(value);
});
it.each([undefined, null, 0, -1, 1.5, NaN, Infinity])(
  "renders no pill or placeholder for %s",
  (value) => {
    render(<CockpitCallStatistics compactionCount={value} />);
    expect(screen.queryByText("Compactions")).toBeNull();
    expect(screen.getByText("Total").parentElement?.nextElementSibling).toBeNull();
  },
);
it.each([1, 12])(
  "appends focusable saved total %s without changing neighboring metrics",
  (count) => {
    render(
      <CockpitCallStatistics
        compactionCount={count}
        cost={1.25}
        usage={{ input: 1, cacheRead: 1, cacheWrite: 0 }}
      />,
    );
    const pill = screen.getByText("Compactions").parentElement!;
    expect(pill.querySelector("dd")?.textContent).toBe(String(count));
    expect(
      pill
        .closest(".cockpit-call-statistics-metrics")
        ?.nextElementSibling?.getAttribute("aria-label"),
    ).toBe("Timing breakdown");
    expect(
      [...document.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt")].map(
        (e) => e.textContent,
      ),
    ).toEqual([
      "Cost",
      "Cache hit",
      "Calls",
      "Avg first",
      "Output",
      "Compactions",
      "Total",
      "Model wait",
      "Model stream",
      "Tool execute",
      "Idle",
      "Unknown",
    ]);
    expect(screen.getByText("Cost").parentElement?.textContent).toBe("Cost$1.25");
    expect(screen.getByText("Cache hit").parentElement?.textContent).toBe("Cache hit50.0%");
    expect(pill.title).toBe("Successful compactions in the saved session.");
    const help = screen.getByText("Measurement details").closest("details")!;
    expect(help.open).toBe(false);
    expect(help).toHaveTextContent("manual and automatic");
    expect(help).toHaveTextContent("Authoritative snapshot refreshed");
    expect(pill.tabIndex).toBe(0);
    pill.focus();
    expect(document.activeElement).toBe(pill);
  },
);
it("replaces totals idempotently, retains through display changes and enforces saved-session barriers", () => {
  const store = createTestStore();
  const snapshot = (sid = "A") => selectPiSessionStatusSnapshotForSession(store.getState(), sid);
  const receive = (count: number | null, path = "/A", sid = "A") =>
    store.dispatch(
      sessionCompactionCountReceived({
        sessionId: sid,
        sessionPath: path,
        sessionCompactionCount: count,
      }),
    );
  for (const sid of ["A", "B"]) {
    store.dispatch(sessionConnecting(sid));
    store.dispatch(sessionConnected(sid));
    store.dispatch(sessionPathUpdated({ sessionId: sid, sessionPath: `/${sid}` }));
  }
  receive(1);
  const first = snapshot();
  receive(1);
  expect(snapshot()).toBe(first);
  store.dispatch(clearActivity("A"));
  store.dispatch(activityLoaded({ sessionId: "A", entries: [] }));
  expect(snapshot()).toBe(first);
  receive(2);
  expect(snapshot()).not.toBe(first);
  expect(snapshot().sessionCompactionCount).toBe(2);
  expect(snapshot("B").sessionCompactionCount).toBeNull();
  receive(0, "/B", "B");
  expect(snapshot("B").sessionCompactionCount).toBe(0);
  store.dispatch(sessionRestorationStarted("A"));
  receive(2);
  expect(snapshot().sessionCompactionCount).toBeNull();
  store.dispatch(sessionPathUpdated({ sessionId: "A", sessionPath: "/reopened" }));
  store.dispatch(sessionRestorationCompleted("A"));
  receive(2); // Late old-path totals, zero and invalid replacement must all be rejected.
  receive(0);
  receive(null);
  expect(snapshot().sessionCompactionCount).toBeNull();
  receive(3, "/reopened");
  expect(snapshot().sessionCompactionCount).toBe(3);
  store.dispatch(sessionDisconnected("A"));
  receive(3, "/reopened");
  expect(snapshot().sessionCompactionCount).toBeNull();
  store.dispatch(sessionConnecting("A"));
  store.dispatch(sessionConnected("A"));
  receive(3, "/reopened");
  expect(snapshot().sessionCompactionCount).toBe(3);
});
