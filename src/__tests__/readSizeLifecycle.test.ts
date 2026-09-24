import { describe, expect, it, vi } from "vitest";
import {
  activityLoaded,
  compactHydrationReleased,
  compactHydrationStarted,
  compactHydrationSucceeded,
  piRpcSlice,
  sessionConnecting,
  toolUseEnded,
  toolUseStarted,
} from "../features/session-interaction/state/piRpcSlice";
import {
  deriveLargestExactFileReads,
  deriveLargestExactToolResults,
} from "../features/cockpit/domain/cockpitGeneral";
import type { PiRpcActivityEntry } from "../shared/piActivity";

describe("persisted read-size lifecycle", () => {
  it("matches live returned bytes after loading, compacting, hydrating, releasing and reloading", () => {
    const sessionId = "reads";
    const text = `${"é🦀".repeat(500)}\n[Showing lines 20-40 of 900]`;
    // Native pi_history::tests::persisted_read_sizes_survive_load_and_hydration
    // verifies this optional wire metadata from real JSONL, including hydration.
    const results: PiRpcActivityEntry[] = [text, "", "tiny", text].flatMap((content, index) => [
      {
        type: "tool-use",
        id: `read-${index}`,
        name: "read",
        input: {
          path: index === 2 ? "/fixture/small.txt" : "/fixture/source.rs",
          offset: 20,
          limit: 21,
        },
        ts: index * 2,
      },
      {
        type: "tool-result",
        toolUseId: `read-${index}`,
        toolName: "read",
        filePath: index === 2 ? "/fixture/small.txt" : "/fixture/source.rs",
        content,
        exactResultBytes: new TextEncoder().encode(content).length,
        isError: false,
        ts: index * 2 + 1,
        hydrateRef: { sessionPath: "/fixture/reads.jsonl", lineNumber: index * 2 + 2 },
      },
    ]);
    const initial = piRpcSlice.reducer(undefined, sessionConnecting(sessionId));
    let live = initial;
    for (const entry of results) {
      if (entry.type === "tool-use") {
        live = piRpcSlice.reducer(
          live,
          toolUseStarted({ sessionId, id: entry.id, name: entry.name, input: entry.input }),
        );
      } else if (entry.type === "tool-result") {
        const clock = vi.spyOn(Date, "now").mockReturnValue(entry.ts);
        live = piRpcSlice.reducer(live, toolUseEnded({ sessionId, ...entry }));
        clock.mockRestore();
      }
    }
    const expected = deriveLargestExactFileReads(live.sessions[sessionId].activityLog);
    expect(expected).toMatchObject({
      totalExactBytes: 6062,
      unavailableReadCount: 0,
      completedReadCount: 4,
    });
    expect(expected.rows).toHaveLength(1);
    expect(expected.rows[0]).toMatchObject({ bytes: 6058, readCount: 3 });
    let loaded = piRpcSlice.reducer(initial, activityLoaded({ sessionId, entries: results }));
    const assertMetrics = () => {
      expect(deriveLargestExactFileReads(loaded.sessions[sessionId].activityLog)).toEqual(expected);
      expect(deriveLargestExactToolResults(loaded.sessions[sessionId].activityLog).rows).toEqual(
        [],
      );
    };
    assertMetrics();
    const padding: PiRpcActivityEntry[] = Array.from({ length: 205 }, (_, index) => ({
      type: "text",
      delta: "later activity",
      ts: 100 + index,
    }));
    loaded = piRpcSlice.reducer(
      loaded,
      activityLoaded({ sessionId, entries: [...results, ...padding] }),
    );
    assertMetrics();
    const compact = loaded.sessions[sessionId].activityLog.find(
      (entry) => entry.type === "compact" && entry.originalType === "tool-result",
    );
    if (!compact || compact.type !== "compact") throw new Error("read result was not compacted");
    expect(compact).not.toHaveProperty("content");
    expect(compact).not.toHaveProperty("hydratedEntry");
    expect(compact.exactResultBytes).toBe(3029);
    const original = results[1];
    if (original.type !== "tool-result") throw new Error("missing original");
    loaded = piRpcSlice.reducer(
      loaded,
      compactHydrationStarted({ sessionId, compactId: compact.id }),
    );
    loaded = piRpcSlice.reducer(
      loaded,
      compactHydrationSucceeded({ sessionId, compactId: compact.id, entry: original }),
    );
    assertMetrics();
    loaded = piRpcSlice.reducer(
      loaded,
      compactHydrationReleased({ sessionId, compactId: compact.id }),
    );
    assertMetrics();
    expect(
      loaded.sessions[sessionId].activityLog.find(
        (entry) => entry.type === "compact" && entry.id === compact.id,
      ),
    ).toMatchObject({ exactResultBytes: 3029, hydratedEntry: undefined });
    loaded = piRpcSlice.reducer(loaded, activityLoaded({ sessionId, entries: results }));
    assertMetrics();
  });
});
