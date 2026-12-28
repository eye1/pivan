import { act, fireEvent, waitFor } from "@testing-library/react";
import { useSelector } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { buildActivityFeedRenderPlan } from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import {
  activityLoaded,
  compactHydrationReleased,
  compactHydrationStarted,
  compactHydrationSucceeded,
  sessionConnecting,
  textReceived,
  thinkingReceived,
  thinkingEnded,
} from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
import type { RootState } from "../store/store";
import { createTestStore } from "./factories";
import { renderWithProviders } from "./test-utils";

function history(count = 260): PiRpcActivityEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    type: "text",
    delta: `Original assistant ${i}`,
    ts: i + 1,
    hydrateRef: { sessionPath: "/fixture/session.jsonl", lineNumber: i + 1 },
  }));
}

function setup(entries: PiRpcActivityEntry[]) {
  const store = createTestStore();
  store.dispatch(sessionConnecting("history"));
  store.dispatch(activityLoaded({ sessionId: "history", entries }));
  const hydrate = vi.fn((compactId: string) => {
    store.dispatch(compactHydrationStarted({ sessionId: "history", compactId }));
  });
  const release = vi.fn((compactId: string) => {
    store.dispatch(compactHydrationReleased({ sessionId: "history", compactId }));
  });
  function ConnectedFeed() {
    const log = useSelector((state: RootState) => state.piRpc.sessions.history.activityLog);
    return (
      <ActivityFeed
        activityLog={log}
        isRunning={false}
        onHydrateCompactEntry={hydrate}
        onReleaseCompactEntry={release}
      />
    );
  }
  return { ...renderWithProviders(<ConnectedFeed />, { store }), store, hydrate, release };
}

function toggle(details: HTMLDetailsElement, open: boolean) {
  details.open = open;
  fireEvent(details, new Event("toggle"));
}

function firstCompact(store: ReturnType<typeof createTestStore>) {
  const entry = store
    .getState()
    .piRpc.sessions.history.activityLog.find((e) => e.type === "compact");
  if (!entry || entry.type !== "compact") throw new Error("Fixture must compact history");
  return entry;
}

describe("historical Session disclosure with real load/compaction and hydration reducers", () => {
  it.each(["initial-prompt", "user-input", "no-marker"] as const)(
    "does not auto-open or hydrate old rows with %s history",
    async (marker) => {
      const entries = history();
      if (marker === "initial-prompt") {
        entries.unshift({ type: marker, text: "Original prompt", source: "manual", ts: 0 });
      } else if (marker === "user-input") {
        entries.unshift({ type: marker, text: "Original prompt", ts: 0 });
      }
      const { container, hydrate, store } = setup(entries);
      const rows = Array.from(container.querySelectorAll<HTMLDetailsElement>(".pi-entry-compact"));
      expect(rows.length).toBeGreaterThan(50);
      expect(rows.every((row) => !row.open)).toBe(true);
      expect(container.querySelector(".pi-compact-hydration-body")).toBeNull();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      expect(hydrate).not.toHaveBeenCalled();
      act(() => store.dispatch(activityLoaded({ sessionId: "history", entries })));
      expect(container.querySelector(".pi-entry-compact[open]")).toBeNull();
      expect(container.querySelector(".pi-compact-hydrated-entry")).toBeNull();
    },
  );

  it("recognizes compact user markers without hydrating their original text", () => {
    const entries = trimAndCompactActivity([
      { type: "user-input", text: "first turn", ts: -1 },
      ...history(10),
      { type: "user-input", text: "latest turn", ts: 0 },
      ...history(),
    ]);
    expect(buildActivityFeedRenderPlan(entries).latestUserInputIdx).toBe(11);
  });

  it("does not exempt early-budget-compacted bodies in a long current turn", async () => {
    const entries: PiRpcActivityEntry[] = [
      { type: "user-input", text: "Long current turn", ts: 0 },
      { ...history(1)[0], type: "text", delta: "large original ".repeat(80_000) },
      ...history(55).map((entry) => ({ ...entry, ts: entry.ts + 1 })),
    ];
    const { container, hydrate, store } = setup(entries);
    expect(store.getState().piRpc.sessions.history.activityLog[0].type).toBe("user-input");
    const old = container.querySelector<HTMLDetailsElement>(".pi-entry-compact")!;
    expect(old.open).toBe(false);
    expect(old.querySelector(".pi-compact-hydration-body")).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(hydrate).not.toHaveBeenCalled();
  });

  it("retains the working-resume control and explicit open/close/late-result/reopen behavior", async () => {
    const entries = [...history(), { type: "user-input" as const, text: "New turn", ts: 999 }];
    const { container, hydrate, release, store } = setup(entries);
    const compact = firstCompact(store);
    const row = container.querySelector<HTMLDetailsElement>(".pi-entry-compact")!;
    expect(row.open).toBe(false);
    toggle(row, true);
    expect(hydrate).toHaveBeenCalledWith(compact.id);
    act(() =>
      store.dispatch(
        compactHydrationSucceeded({
          sessionId: "history",
          compactId: compact.id,
          entry: { type: "text", delta: "Recovered original", ts: compact.ts },
        }),
      ),
    );
    expect(row.querySelector(".pi-compact-hydrated-entry")).not.toBeNull();
    act(() =>
      store.dispatch(compactHydrationStarted({ sessionId: "other", compactId: compact.id })),
    );
    expect(row.open).toBe(true);
    toggle(row, false);
    expect(release).toHaveBeenCalledWith(compact.id);
    act(() =>
      store.dispatch(
        compactHydrationSucceeded({
          sessionId: "history",
          compactId: compact.id,
          entry: { type: "text", delta: "Late original", ts: compact.ts },
        }),
      ),
    );
    expect(firstCompact(store).hydratedEntry).toBeUndefined();
    expect(row.querySelector(".pi-compact-hydration-body")).toBeNull();
    toggle(row, true);
    await waitFor(() => expect(firstCompact(store).hydrateStatus).toBe("loading"));
    expect(hydrate).toHaveBeenCalledTimes(2);
  });

  it("releases an explicitly opened row on unmount and rejects its late result", () => {
    const { container, store, unmount, release } = setup(history());
    const compact = firstCompact(store);
    toggle(container.querySelector<HTMLDetailsElement>(".pi-entry-compact")!, true);
    expect(firstCompact(store).hydrateStatus).toBe("loading");
    unmount();
    expect(release).toHaveBeenCalledWith(compact.id);
    act(() =>
      store.dispatch(
        compactHydrationSucceeded({
          sessionId: "history",
          compactId: compact.id,
          entry: { type: "text", delta: "Late after switch", ts: compact.ts },
        }),
      ),
    );
    expect(firstCompact(store).hydratedEntry).toBeUndefined();
  });

  it("does not reuse an explicitly expanded raw body's disclosure after compaction", () => {
    const { container, store, hydrate } = setup(history(200));
    const raw = container.querySelector<HTMLDetailsElement>("details.pi-entry-assistant")!;
    toggle(raw, true);
    expect(raw.textContent).toContain("Original assistant 0");
    act(() => store.dispatch(thinkingReceived({ sessionId: "history", delta: "Cross threshold" })));
    const compact = container.querySelector<HTMLDetailsElement>(".pi-entry-compact")!;
    expect(compact.open).toBe(false);
    expect(compact.querySelector(".pi-compact-hydration-body")).toBeNull();
    expect(hydrate).not.toHaveBeenCalled();
  });

  it("keeps live raw-to-compact history closed and recent content visible", async () => {
    const { container, store, hydrate } = setup(history(200));
    expect(container.querySelector(".pi-entry-compact")).toBeNull();
    act(() => {
      for (let i = 0; i < 55; i += 1) {
        store.dispatch(thinkingReceived({ sessionId: "history", delta: `Live thought ${i}` }));
        store.dispatch(thinkingEnded("history"));
        store.dispatch(textReceived({ sessionId: "history", delta: `Live answer ${i}` }));
      }
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(container.querySelectorAll(".pi-entry-compact").length).toBeGreaterThan(100);
    expect(container.querySelector(".pi-entry-compact[open]")).toBeNull();
    expect(container.querySelector(".pi-compact-hydration-body")).toBeNull();
    expect(container.textContent).toContain("Live answer 54");
    expect(hydrate).not.toHaveBeenCalled();
  });

  it("detaches and releases a default-open compact body when it ages into history", async () => {
    const compact: PiRpcActivityEntry = {
      type: "compact",
      id: "recent-body",
      originalType: "text",
      title: "Assistant",
      ts: 0,
      hydrateStatus: "loaded",
      hydratedEntry: { type: "text", delta: "Recent original", ts: 0 },
    };
    const { container, store, release } = setup([compact]);
    const row = container.querySelector<HTMLDetailsElement>(".pi-entry-compact")!;
    expect(row.open).toBe(true);
    expect(row.querySelector(".pi-compact-hydrated-entry")).not.toBeNull();
    act(() =>
      store.dispatch(activityLoaded({ sessionId: "history", entries: [compact, ...history(55)] })),
    );
    await waitFor(() => expect(row.open).toBe(false));
    await waitFor(() => expect(row.querySelector(".pi-compact-hydration-body")).toBeNull());
    await waitFor(() => expect(release).toHaveBeenCalledWith("recent-body"));
    expect(firstCompact(store).hydratedEntry).toBeUndefined();
  });
});
