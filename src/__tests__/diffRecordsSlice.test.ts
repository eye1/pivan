import { describe, expect, it } from "vitest";
import type { DiffRecord } from "../types";
import {
  diffRecordsSlice,
  diffRecordUpserted,
  type DiffRecordsState,
} from "../store/slices/diffRecordsSlice";

const reduce = diffRecordsSlice.reducer;

function record(patch: Partial<DiffRecord> = {}): DiffRecord {
  return {
    id: "pi:1:tool-1:/src/a.ts",
    source: "pi-rpc-tool-result-diff",
    path: "/src/a.ts",
    createdTs: 1000,
    before: "old",
    after: "new",
    sessionId: 1,
    turnId: "turn-1",
    toolCallId: "tool-1",
    toolName: "edit",
    ...patch,
  };
}

function emptyState(): DiffRecordsState {
  return { byId: {}, order: [], bySessionId: {}, byPath: {} };
}

describe("diffRecordsSlice", () => {
  it("upserts a record and indexes it by session and path", () => {
    const state = reduce(emptyState(), diffRecordUpserted(record()));

    expect(state.byId["pi:1:tool-1:/src/a.ts"]?.after).toBe("new");
    expect(state.order).toEqual(["pi:1:tool-1:/src/a.ts"]);
    expect(state.bySessionId[1]).toEqual(["pi:1:tool-1:/src/a.ts"]);
    expect(state.byPath["/src/a.ts"]).toEqual(["pi:1:tool-1:/src/a.ts"]);
  });

  it("updates indexes when an existing record changes session or path", () => {
    let state = reduce(emptyState(), diffRecordUpserted(record()));
    state = reduce(
      state,
      diffRecordUpserted(record({ path: "/src/b.ts", sessionId: 2, after: "newer" })),
    );

    expect(state.order).toEqual(["pi:1:tool-1:/src/a.ts"]);
    expect(state.byId["pi:1:tool-1:/src/a.ts"]?.path).toBe("/src/b.ts");
    expect(state.bySessionId[1]).toBeUndefined();
    expect(state.bySessionId[2]).toEqual(["pi:1:tool-1:/src/a.ts"]);
    expect(state.byPath["/src/a.ts"]).toBeUndefined();
    expect(state.byPath["/src/b.ts"]).toEqual(["pi:1:tool-1:/src/a.ts"]);
  });

  it("upserts multiple records without duplicate order entries", () => {
    const state = reduce(
      emptyState(),
      diffRecordsSlice.actions.diffRecordsUpserted([
        record(),
        record({ id: "git:/src/a.ts", source: "git-working-tree", sessionId: undefined }),
        record({ after: "newer" }),
      ]),
    );

    expect(state.order).toEqual(["pi:1:tool-1:/src/a.ts", "git:/src/a.ts"]);
    expect(state.byId["pi:1:tool-1:/src/a.ts"]?.after).toBe("newer");
  });

  it("removes records from all indexes", () => {
    let state = reduce(
      emptyState(),
      diffRecordsSlice.actions.diffRecordsUpserted([
        record(),
        record({ id: "pi:1:tool-2:/src/a.ts", toolCallId: "tool-2", createdTs: 1200 }),
      ]),
    );
    state = reduce(state, diffRecordsSlice.actions.diffRecordRemoved("pi:1:tool-1:/src/a.ts"));

    expect(state.byId["pi:1:tool-1:/src/a.ts"]).toBeUndefined();
    expect(state.order).toEqual(["pi:1:tool-2:/src/a.ts"]);
    expect(state.bySessionId[1]).toEqual(["pi:1:tool-2:/src/a.ts"]);
    expect(state.byPath["/src/a.ts"]).toEqual(["pi:1:tool-2:/src/a.ts"]);
  });

  it("clears all records and indexes", () => {
    const seeded = reduce(emptyState(), diffRecordUpserted(record()));
    const state = reduce(seeded, diffRecordsSlice.actions.diffRecordsCleared());

    expect(state).toEqual(emptyState());
  });
});
