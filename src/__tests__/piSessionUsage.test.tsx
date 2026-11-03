import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { deriveCacheHitRate, normalizeSessionUsage } from "../shared/piSessionStatus";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { createTestStore } from "./factories/store";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionPathUpdated,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionUsageReceived,
  clearActivity,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiSessionStatusSnapshotForSession } from "../features/session-interaction/state/piRpcSelectors";

afterEach(cleanup);
const usage = { input: 100, cacheRead: 300, cacheWrite: 100 };

describe("Pi aggregate session usage", () => {
  it.each([
    [usage, 60],
    [{ input: 100, cacheRead: 0, cacheWrite: 100 }, 0],
    [{ input: 0, cacheRead: 300, cacheWrite: 0 }, 100],
    [{ input: 0, cacheRead: 0, cacheWrite: 0 }, null],
    [{ ...usage, output: 999999, total: 9999999 }, 60],
    // One small 100% request and one large 0% request: ratio of sums, not 50%.
    [{ input: 900, cacheRead: 100, cacheWrite: 0 }, 10],
  ])("derives aggregate rate for %j", (value, expected) => {
    expect(deriveCacheHitRate(value)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    {},
    { input: 1, cacheRead: 2 },
    ...["input", "cacheRead", "cacheWrite"].flatMap((key) =>
      [-1, NaN, Infinity, "10", null].map((value) => ({ ...usage, [key]: value })),
    ),
    { input: Number.MAX_VALUE, cacheRead: Number.MAX_VALUE, cacheWrite: 0 },
  ])("rejects unavailable/invalid usage %j", (value) => {
    expect(normalizeSessionUsage(value)).toBeNull();
    expect(deriveCacheHitRate(value)).toBeNull();
  });

  it.each([
    [usage, "60.0%"],
    [{ input: 1, cacheRead: 0, cacheWrite: 0 }, "0.0%"],
    [{ input: 0, cacheRead: 1, cacheWrite: 0 }, "100.0%"],
    [null, "—"],
    [{ input: 0, cacheRead: 0, cacheWrite: 0 }, "—"],
  ])(
    "renders %j immediately after Cost with a focusable explanatory tooltip",
    (value, expected) => {
      render(<CockpitCallStatistics usage={value} cost={1.25} />);
      const pill = screen.getByText("Cache hit").parentElement!;
      expect(pill.querySelector("dd")?.textContent).toBe(expected);
      expect(pill.previousElementSibling?.textContent).toBe("Cost$1.25");
      expect(pill.tabIndex).toBe(0);
      expect(pill.title).toBe("Percentage of recorded input tokens read from cache.");
      const help = screen.getByText("Measurement details").closest("details")!;
      expect(help.open).toBe(false);
      expect(help).toHaveTextContent("Full selected-session recorded usage from Pi");
      expect(help).toHaveTextContent("cacheRead + cacheWrite");
      pill.focus();
      expect(document.activeElement).toBe(pill);
      expect(screen.getByText("Output").parentElement?.textContent).toBe("Output—");
    },
  );

  it("replaces snapshots idempotently, isolates identities and keeps stable projections", () => {
    const store = createTestStore();
    const snapshot = (sid = "A") => selectPiSessionStatusSnapshotForSession(store.getState(), sid);
    const receive = (sessionPath = "/A", sessionUsage = usage) =>
      store.dispatch(sessionUsageReceived({ sessionId: "A", sessionPath, sessionUsage }));
    store.dispatch(sessionConnecting("A"));
    expect(snapshot().sessionUsage).toBeNull();
    store.dispatch(sessionConnected("A"));
    store.dispatch(sessionPathUpdated({ sessionId: "A", sessionPath: "/A" }));
    receive();
    const first = snapshot();
    receive();
    expect(snapshot()).toBe(first);
    store.dispatch(clearActivity("A"));
    expect(snapshot()).toBe(first);
    store.dispatch(sessionConnecting("B"));
    store.dispatch(sessionConnected("B"));
    expect(snapshot("B").sessionUsage).toBeNull();
    expect(snapshot()).toBe(first);
    receive("/A", { ...usage, cacheRead: 0 });
    expect(snapshot()).not.toBe(first);
    expect(deriveCacheHitRate(snapshot().sessionUsage)).toBe(0);
    store.dispatch(sessionRestorationStarted("A"));
    receive(); // Even matching old-path stats cannot republish while Resume is pending.
    expect(snapshot().sessionUsage).toBeNull();
    store.dispatch(sessionPathUpdated({ sessionId: "A", sessionPath: "/new" }));
    receive(); // Old workflow identity cannot undo Redux path replacement.
    expect(snapshot().sessionUsage).toBeNull();
    receive("/new");
    expect(snapshot().sessionUsage).toBeNull();
    store.dispatch(sessionRestorationCompleted("A"));
    receive("/new");
    expect(snapshot().sessionUsage).toEqual(usage);
    store.dispatch(sessionDisconnected("A"));
    receive("/new");
    expect(snapshot().sessionUsage).toBeNull();
    store.dispatch(sessionConnecting("A"));
    expect(snapshot().sessionUsage).toBeNull();
  });
});
