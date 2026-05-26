import { describe, expect, it } from "vitest";
import type { DiffRecord } from "../types";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import { diffRecordsUpserted } from "../store/slices/diffRecordsSlice";
import {
  selectAllDiffRecords,
  selectCockpitDiffRecordProjectionsForLiveSession,
  selectCompactDiffRecordPreviews,
  selectDiffRecordById,
  selectDiffRecordsByIds,
  selectDiffRecordsForSessionId,
  selectDiffTimelineForLiveSession,
} from "../store/selectors/diffRecordsSelectors";
import { createTestStore } from "./factories/store";
import type { RootState } from "../store/store";

function diffRecord(patch: Partial<DiffRecord> = {}): DiffRecord {
  return {
    id: "pi:1:tool-1:/src/a.ts",
    source: "pi-rpc-tool-result-diff",
    path: "/src/a.ts",
    createdTs: 1000,
    before: "old\nvalue",
    after: "new\nvalue",
    sessionId: 1,
    turnId: "turn-1",
    toolCallId: "tool-1",
    toolName: "edit",
    hunks: [
      {
        path: "/src/a.ts",
        beforeStartLine: 1,
        beforeEndLine: 1,
        afterStartLine: 1,
        afterEndLine: 1,
        oldText: "old",
        newText: "new",
      },
    ],
    ...patch,
  };
}

function seededState(): RootState {
  const store = createTestStore();
  store.dispatch(userLiveSessionChanged(1));
  store.dispatch(
    diffRecordsUpserted([
      diffRecord(),
      diffRecord({
        id: "pi:1:tool-2:/src/b.ts",
        path: "/src/b.ts",
        createdTs: 1300,
        toolCallId: "tool-2",
        turnId: "turn-2",
        before: "",
        after: "created\nfile",
        hunks: [],
      }),
      diffRecord({
        id: "pi:2:tool-3:/src/c.ts",
        path: "/src/c.ts",
        createdTs: 1200,
        sessionId: 2,
        toolCallId: "tool-3",
        turnId: "turn-3",
      }),
      diffRecord({
        id: "git:/src/a.ts",
        source: "git-working-tree",
        sessionId: undefined,
        turnId: undefined,
        toolCallId: undefined,
        toolName: undefined,
        createdTs: 1400,
      }),
    ]),
  );
  return store.getState() as RootState;
}

describe("diff record selectors", () => {
  it("selects full diff records by id and ids", () => {
    const state = seededState();

    expect(selectDiffRecordById(state, "pi:1:tool-1:/src/a.ts")?.path).toBe("/src/a.ts");
    expect(selectDiffRecordById(state, null)).toBeNull();
    expect(selectDiffRecordsByIds(state, ["missing", "git:/src/a.ts"])).toHaveLength(1);
    expect(selectAllDiffRecords(state).map((record) => record.id)).toEqual([
      "pi:1:tool-1:/src/a.ts",
      "pi:1:tool-2:/src/b.ts",
      "pi:2:tool-3:/src/c.ts",
      "git:/src/a.ts",
    ]);
  });

  it("builds compact previews without exposing full before/after payloads", () => {
    const preview = selectCompactDiffRecordPreviews(seededState()).find(
      (item) => item.id === "pi:1:tool-1:/src/a.ts",
    );

    expect(preview).toEqual({
      id: "pi:1:tool-1:/src/a.ts",
      path: "/src/a.ts",
      source: "pi-rpc-tool-result-diff",
      createdTs: 1000,
      beforeLineCount: 2,
      afterLineCount: 2,
      beforeCharCount: 9,
      afterCharCount: 9,
      hunkCount: 1,
    });
  });

  it("selects per-session records newest-first", () => {
    const state = seededState();

    expect(selectDiffRecordsForSessionId(state, 1).map((record) => record.id)).toEqual([
      "pi:1:tool-2:/src/b.ts",
      "pi:1:tool-1:/src/a.ts",
    ]);
  });

  it("builds a live-session timeline", () => {
    const timeline = selectDiffTimelineForLiveSession(seededState());

    expect(timeline).toEqual([
      {
        id: "pi:1:tool-2:/src/b.ts",
        path: "/src/b.ts",
        source: "pi-rpc-tool-result-diff",
        createdTs: 1300,
        turnId: "turn-2",
        toolCallId: "tool-2",
        toolName: "edit",
      },
      {
        id: "pi:1:tool-1:/src/a.ts",
        path: "/src/a.ts",
        source: "pi-rpc-tool-result-diff",
        createdTs: 1000,
        turnId: "turn-1",
        toolCallId: "tool-1",
        toolName: "edit",
      },
    ]);
  });

  it("projects live cockpit diff refs from records that have turn IDs", () => {
    const projections = selectCockpitDiffRecordProjectionsForLiveSession(seededState());

    expect(projections).toEqual([
      {
        turnId: "turn-2",
        path: "/src/b.ts",
        diffRecordId: "pi:1:tool-2:/src/b.ts",
        ts: 1300,
        source: "pi-rpc-tool-result-diff",
        toolCallId: "tool-2",
        toolName: "edit",
      },
      {
        turnId: "turn-1",
        path: "/src/a.ts",
        diffRecordId: "pi:1:tool-1:/src/a.ts",
        ts: 1000,
        source: "pi-rpc-tool-result-diff",
        toolCallId: "tool-1",
        toolName: "edit",
      },
    ]);
  });
});
