import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { normalizeSessionUserMessageCount } from "../shared/piSessionStatus";
import { createTestStore } from "./factories/store";
import {
  activityLoaded,
  clearActivity,
  compactionStarted,
  compactionEnded,
  piRpcSlice,
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionPathUpdated,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionUserMessageCountReceived,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiSessionStatusSnapshotForSession } from "../features/session-interaction/state/piRpcSelectors";

afterEach(cleanup);

it.each([undefined, null, "2", -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
  "rejects unavailable/invalid raw user total %s",
  (raw) => expect(normalizeSessionUserMessageCount(raw)).toBeNull(),
);
it.each([0, 1, 2, 3, Number.MAX_SAFE_INTEGER])("preserves raw U=%s without subtraction", (raw) => {
  expect(normalizeSessionUserMessageCount(raw)).toBe(raw);
});
it.each([undefined, null, 0, 1, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  "hides U=%s without a gap or placeholder",
  (raw) => {
    render(<CockpitCallStatistics userMessageCount={raw} />);
    expect(screen.queryByText("Operator messages")).toBeNull();
    expect(screen.getByText("Total").parentElement?.nextElementSibling).toBeNull();
  },
);
it.each([2, 3, Number.MAX_SAFE_INTEGER])("subtracts exactly once for U=%s", (raw) => {
  render(
    <CockpitCallStatistics
      userMessageCount={raw}
      compactionCount={2}
      cost={1.25}
      usage={{ input: 1, cacheRead: 1, cacheWrite: 0 }}
    />,
  );
  const pill = screen.getByText("Operator messages").parentElement!;
  expect(pill.querySelector("dd")?.textContent).toBe(String(raw - 1));
  expect(pill.previousElementSibling?.textContent).toBe("Compactions2");
  expect(pill.nextElementSibling).toBeNull();
  expect(pill.title).toBe("Saved user messages minus the assumed initial prompt.");
  const help = screen.getByText("Measurement details").closest("details")!;
  expect(help.open).toBe(false);
  for (const fact of [
    "minus one assumed initial prompt",
    "Origin is not classified",
    "plain Pi sessions use the same subtraction",
    "Snapshot refreshed on connection",
  ])
    expect(help).toHaveTextContent(fact);
  expect(pill.tabIndex).toBe(0);
  pill.focus();
  expect(document.activeElement).toBe(pill);
  expect(screen.getByText("Cost").parentElement?.textContent).toBe("Cost$1.25");
  expect(screen.getByText("Cache hit").parentElement?.textContent).toBe("Cache hit50.0%");
});

it("keeps saved snapshots independent of display/compaction and resets only across identity barriers", () => {
  const store = createTestStore();
  const value = (sid = "A") => selectPiSessionStatusSnapshotForSession(store.getState(), sid);
  const receive = (count: number | null, path = "/A", sid = "A") =>
    store.dispatch(
      sessionUserMessageCountReceived({
        sessionId: sid,
        sessionPath: path,
        sessionUserMessageCount: count,
      }),
    );
  for (const sid of ["A", "B"]) {
    store.dispatch(sessionConnecting(sid));
    store.dispatch(sessionConnected(sid));
    store.dispatch(sessionPathUpdated({ sessionId: sid, sessionPath: `/${sid}` }));
  }
  receive(3);
  const first = value();
  receive(3);
  expect(value()).toBe(first);
  store.dispatch(clearActivity("A"));
  store.dispatch(activityLoaded({ sessionId: "A", entries: [] }));
  store.dispatch(compactionStarted({ sessionId: "A", reason: "manual" }));
  store.dispatch(compactionEnded({ sessionId: "A", reason: "manual" }));
  expect(value().sessionUserMessageCount).toBe(3);
  expect(value("B").sessionUserMessageCount).toBeNull();
  receive(2, "/B", "B");
  expect(value("B").sessionUserMessageCount).toBe(2);
  store.dispatch(sessionRestorationStarted("A"));
  receive(99);
  expect(value().sessionUserMessageCount).toBeNull();
  store.dispatch(sessionPathUpdated({ sessionId: "A", sessionPath: "/reopen" }));
  store.dispatch(sessionRestorationCompleted("A"));
  receive(4, "/reopen");
  for (const old of [0, null, 99]) receive(old);
  expect(value().sessionUserMessageCount).toBe(4);
  store.dispatch(sessionDisconnected("A"));
  receive(4, "/reopen");
  expect(value().sessionUserMessageCount).toBeNull();
  store.dispatch(sessionConnecting("A"));
  store.dispatch(
    piRpcSlice.actions.recoveryLiveFactsApplied({
      sessionId: "A",
      running: false,
      compacting: false,
      tools: [],
      question: null,
    }),
  );
  expect(value().sessionUserMessageCount).toBeNull(); // Same-native reset needs a new saved snapshot.
  receive(4, "/reopen");
  expect(value().sessionUserMessageCount).toBe(4);
  receive(null, "/reopen");
  expect(value().sessionUserMessageCount).toBeNull();
});
