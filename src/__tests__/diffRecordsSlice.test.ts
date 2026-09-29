import { describe, expect, it } from "vitest";
import type { DiffRecord } from "../shared/cockpitFacts";
import {
  canonicalizeDiffPath,
  diffPayloadIdentity,
  diffRecordFromPiRpcPayload,
} from "../shared/diffRecords";
import { diffRecordsSlice, diffRecordUpserted } from "../store/slices/diffRecordsSlice";

const reduce = diffRecordsSlice.reducer;
type DiffRecordsState = ReturnType<typeof reduce>;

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

describe("diff record path helpers", () => {
  it("canonicalizes relative paths against the workspace root", () => {
    expect(canonicalizeDiffPath("src/a.ts", "/ws")).toBe("/ws/src/a.ts");
    expect(canonicalizeDiffPath("/ws/src/a.ts", "/ws")).toBe("/ws/src/a.ts");
  });

  it("uses canonical paths for Pi RPC record identity and storage", () => {
    const diffRecord = diffRecordFromPiRpcPayload({
      sessionId: 1,
      path: "src/a.ts",
      workspaceRoot: "/ws",
      now: 1000,
      diffPayload: { before: "old", after: "new" },
      toolCallId: "tool-1",
    });

    expect(diffRecord.id).toBe(
      `pi:1:tool-1:/ws/src/a.ts:${diffPayloadIdentity({ before: "old", after: "new" })}`,
    );
    expect(diffRecord.path).toBe("/ws/src/a.ts");
  });

  it("keeps same tool/same file records distinct when the diff payload changes", () => {
    const first = diffRecordFromPiRpcPayload({
      sessionId: 1,
      path: "src/a.ts",
      workspaceRoot: "/ws",
      now: 1000,
      diffPayload: { before: "old", after: "new" },
      toolCallId: "tool-1",
    });
    const second = diffRecordFromPiRpcPayload({
      sessionId: 1,
      path: "src/a.ts",
      workspaceRoot: "/ws",
      now: 1001,
      diffPayload: { before: "new", after: "newer" },
      toolCallId: "tool-1",
    });

    expect(first.id).not.toBe(second.id);
    expect(first.path).toBe(second.path);
  });
});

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

  it("evicts through every index while preserving shared paths and unrelated records", () => {
    const kept = Array.from({ length: 1000 }, (_, index) => record({ id: `kept-${index}` }));
    const state = reduce(
      emptyState(),
      diffRecordsSlice.actions.diffRecordsUpserted([
        record({ id: "other-session", sessionId: 2 }),
        record({ id: "no-session", sessionId: undefined, source: "git-working-tree" }),
        record({ id: "evicted-shared-path" }),
        record({ id: "evicted-only-path", path: "/unique.ts" }),
        ...kept,
      ]),
    );
    expect(state.byId["evicted-shared-path"]).toBeUndefined();
    expect(state.byId["evicted-only-path"]).toBeUndefined();
    expect(state.byPath["/unique.ts"]).toBeUndefined();
    expect(state.bySessionId[1]).toEqual(kept.map(({ id }) => id));
    expect(state.bySessionId[2]).toEqual(["other-session"]);
    expect(state.byPath["/src/a.ts"]).toEqual([
      "other-session",
      "no-session",
      ...kept.map(({ id }) => id),
    ]);
    expect(state.order).toEqual(state.byPath["/src/a.ts"]);
    expect(state.byId["other-session"]).toBeDefined();
    expect(state.byId["no-session"]).toBeDefined();
  });

  it("clears records for one session and preserves other sessions and non-session records", () => {
    const state = reduce(
      emptyState(),
      diffRecordsSlice.actions.diffRecordsUpserted([
        record(),
        record({ id: "pi:1:tool-2:/src/b.ts", path: "/src/b.ts", toolCallId: "tool-2" }),
        record({ id: "pi:2:tool-1:/src/c.ts", path: "/src/c.ts", sessionId: 2 }),
        record({ id: "git:/src/a.ts", source: "git-working-tree", sessionId: undefined }),
      ]),
    );

    const cleared = reduce(state, diffRecordsSlice.actions.diffRecordsClearedForSession(1));

    expect(cleared.order).toEqual(["pi:2:tool-1:/src/c.ts", "git:/src/a.ts"]);
    expect(cleared.bySessionId[1]).toBeUndefined();
    expect(cleared.bySessionId[2]).toEqual(["pi:2:tool-1:/src/c.ts"]);
    expect(cleared.byPath["/src/a.ts"]).toEqual(["git:/src/a.ts"]);
    expect(cleared.byPath["/src/b.ts"]).toBeUndefined();
    expect(cleared.byId["pi:1:tool-1:/src/a.ts"]).toBeUndefined();
  });

  it("caps session diff records at 1000 while preserving the newest records", () => {
    let state = emptyState();
    for (let i = 0; i < 1005; i += 1) {
      state = reduce(
        state,
        diffRecordUpserted(
          record({
            id: `pi:1:tool-${i}:/src/a.ts`,
            toolCallId: `tool-${i}`,
            createdTs: i,
          }),
        ),
      );
    }

    expect(state.bySessionId[1]).toHaveLength(1000);
    expect(state.byId["pi:1:tool-0:/src/a.ts"]).toBeUndefined();
    expect(state.byId["pi:1:tool-4:/src/a.ts"]).toBeUndefined();
    expect(state.byId["pi:1:tool-5:/src/a.ts"]).toBeDefined();
    expect(state.order).toHaveLength(1000);
  }, 15000);

  it("clearing an absent session leaves every record and index intact", () => {
    const seeded = reduce(emptyState(), diffRecordUpserted(record()));
    const state = reduce(seeded, diffRecordsSlice.actions.diffRecordsClearedForSession(99));
    expect(state).toEqual(seeded);
  });
});
