import { afterEach, describe, expect, it, vi } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import {
  piRpcSlice,
  sessionConnecting,
  turnRunning,
  toolUseStarted,
  toolUseEnded,
  activityLoaded,
  compactHydrationStarted,
  compactHydrationSucceeded,
} from "../features/session-interaction/state/piRpcSlice";
import { deriveLongestLastingToolCalls } from "../features/cockpit/domain/cockpitGeneral";
import { normalizeToolDurationMs, trimAndCompactActivity } from "../shared/piRpcActivityLog";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { qualifyingDuration } from "./factories/cockpitIndicatorCutoffs";

const result = (durationMs?: number) => ({
  sessionId: "s",
  toolUseId: "a",
  content: "ok",
  isError: false,
  durationMs,
});
const retained = (
  durationMs = qualifyingDuration(4000),
): Extract<PiRpcActivityEntry, { type: "tool-result" }> => ({
  type: "tool-result",
  toolUseId: "a",
  content: "ok",
  isError: false,
  ts: 10000,
  durationMs,
  durationBasis: "native-execution",
});
function fixture() {
  const store = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
  store.dispatch(sessionConnecting("s"));
  store.dispatch(turnRunning("s"));
  return { store, log: () => store.getState().piRpc.sessions.s.activityLog };
}
afterEach(() => vi.restoreAllMocks());

describe("completed native tool timing", () => {
  it.each([undefined, null, "1", true, -1, NaN, Infinity, Number.MAX_VALUE])(
    "rejects unusable duration %s without coercion",
    (value) => {
      expect(normalizeToolDurationMs(value)).toBeNull();
    },
  );
  it.each([0, 12.5, 6000])(
    "prefers native %s without a start, including failed tools and duplicates",
    (durationMs) => {
      const f = fixture();
      f.store.dispatch(toolUseEnded({ ...result(durationMs), isError: true }));
      f.store.dispatch(toolUseEnded(result()));
      expect(f.log()).toHaveLength(1);
      expect(f.log()[0]).toMatchObject({
        durationMs,
        durationBasis: "native-execution",
        isError: true,
      });
    },
  );
  it("retains observed fallback, upgrades it once, and never recounts after compaction", () => {
    const f = fixture();
    vi.spyOn(Date, "now").mockReturnValue(1000);
    f.store.dispatch(toolUseStarted({ sessionId: "s", id: "a", name: "bash", input: {} }));
    vi.mocked(Date.now).mockReturnValue(10000);
    f.store.dispatch(toolUseEnded(result(-1)));
    expect(f.log()[1]).toMatchObject({ durationMs: 9000, durationBasis: "observed" });
    f.store.dispatch(toolUseEnded(result(qualifyingDuration(4000))));
    f.store.dispatch(toolUseEnded(result(qualifyingDuration(8000))));
    expect(f.log()).toHaveLength(2);
    expect(f.log()[1]).toMatchObject({
      durationMs: qualifyingDuration(4000),
      durationBasis: "native-execution",
    });
    const compacted = trimAndCompactActivity([
      ...f.log(),
      ...Array.from({ length: 210 }, (_, i): PiRpcActivityEntry => ({
        type: "status",
        status: "later",
        ts: 11000 + i,
      })),
    ]);
    f.store.dispatch(activityLoaded({ sessionId: "s", entries: compacted }));
    const before = f.log().length;
    f.store.dispatch(toolUseEnded(result()));
    expect(f.log()).toHaveLength(before);
    expect(deriveLongestLastingToolCalls(f.log()).rows[0]).toMatchObject({
      durationMs: qualifyingDuration(4000),
      durationBasis: "native-execution",
    });
  });
  it("does not fabricate duration with missing start or a backwards clock", () => {
    const f = fixture();
    vi.spyOn(Date, "now").mockReturnValue(1000);
    f.store.dispatch(toolUseStarted({ sessionId: "s", id: "a", name: "bash", input: {} }));
    vi.mocked(Date.now).mockReturnValue(500);
    f.store.dispatch(toolUseEnded(result()));
    expect(f.log()[1]).not.toHaveProperty("durationMs");
  });
  it("prefers hydrated native timing, retains it across weaker same-session reloads and isolates sessions", () => {
    const f = fixture();
    f.store.dispatch(
      activityLoaded({
        sessionId: "s",
        sessionPath: "/a",
        entries: [
          {
            type: "compact",
            id: "c",
            originalType: "tool-result",
            toolUseId: "a",
            title: "Result",
            ts: 10000,
            durationMs: qualifyingDuration(1000),
            durationBasis: "observed",
          },
        ],
      }),
    );
    f.store.dispatch(compactHydrationStarted({ sessionId: "s", compactId: "c" }));
    f.store.dispatch(
      compactHydrationSucceeded({
        sessionId: "s",
        compactId: "c",
        entry: {
          type: "tool-result",
          toolUseId: "a",
          content: "ok",
          isError: false,
          ts: 10000,
          durationMs: qualifyingDuration(4000),
          durationBasis: "native-execution",
        },
      }),
    );
    expect(deriveLongestLastingToolCalls(f.log()).rows[0]).toMatchObject({
      durationMs: qualifyingDuration(4000),
      durationBasis: "native-execution",
    });
    f.store.dispatch(
      activityLoaded({
        sessionId: "s",
        sessionPath: "/a",
        entries: [
          { type: "tool-result", toolUseId: "a", content: "ok", isError: false, ts: 10000 },
        ],
      }),
    );
    expect(f.log()[0]).toMatchObject({
      durationMs: qualifyingDuration(4000),
      durationBasis: "native-execution",
    });
    f.store.dispatch(
      activityLoaded({
        sessionId: "s",
        sessionPath: "/other",
        entries: [
          { type: "tool-result", toolUseId: "a", content: "ok", isError: false, ts: 10000 },
        ],
      }),
    );
    expect(f.log()[0]).not.toHaveProperty("durationMs");
  });
  it("uses the actual fallback basis when retained native timing is invalid", () => {
    const compact: PiRpcActivityEntry = {
      type: "compact",
      id: "c",
      originalType: "tool-result",
      toolUseId: "a",
      title: "Result",
      ts: 10000,
      durationMs: -1,
      durationBasis: "native-execution",
      hydratedEntry: { ...retained(), durationBasis: "observed" },
    };
    expect(deriveLongestLastingToolCalls([compact]).rows[0]).toMatchObject({
      durationMs: qualifyingDuration(4000),
      durationBasis: "observed",
    });
    const f = fixture();
    f.store.dispatch(activityLoaded({ sessionId: "s", entries: [compact] }));
    f.store.dispatch(compactHydrationStarted({ sessionId: "s", compactId: "c" }));
    f.store.dispatch(
      compactHydrationSucceeded({
        sessionId: "s",
        compactId: "c",
        entry: retained(qualifyingDuration(8000)),
      }),
    );
    expect(f.log()[0]).toMatchObject({
      durationMs: qualifyingDuration(8000),
      durationBasis: "native-execution",
    });
  });
  it("repairs invalid native duplicates but never merges unidentified results", () => {
    const f = fixture();
    f.store.dispatch(activityLoaded({ sessionId: "s", entries: [retained(-1)] }));
    f.store.dispatch(toolUseEnded(result(qualifyingDuration(8000))));
    expect(f.log()[0]).toMatchObject({
      durationMs: qualifyingDuration(8000),
      durationBasis: "native-execution",
    });
    f.store.dispatch(toolUseEnded({ ...result(qualifyingDuration(4000)), toolUseId: "" }));
    f.store.dispatch(toolUseEnded({ ...result(qualifyingDuration(6000)), toolUseId: "" }));
    expect(f.log()).toHaveLength(3);
    expect(deriveLongestLastingToolCalls(f.log()).eligibleDurationCount).toBe(3);
  });
  it("counts duplicate live/history rows once, preferring native over observed", () => {
    const entries: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "a",
        content: "ok",
        isError: false,
        ts: 9000,
        durationMs: qualifyingDuration(6000),
      },
      retained(),
    ];
    expect(deriveLongestLastingToolCalls(entries)).toMatchObject({
      eligibleDurationCount: 1,
      rows: [{ durationMs: qualifyingDuration(4000), durationBasis: "native-execution" }],
    });
  });
});
