import { describe, expect, it } from "vitest";
import { applySessionActivityEvent } from "../shared/cockpitActivity";
import type { SessionActivity } from "../shared/cockpitFacts";

type SessionActivityBySession = Record<number, SessionActivity>;

const SESSION_ID = 7;
const TS1 = 1_000;
const TS2 = 2_000;

function emptyMap(): SessionActivityBySession {
  return {};
}

function getActivity(map: SessionActivityBySession, sid: number): SessionActivity {
  return map[sid] ?? { editingNowPath: null, currentTurnId: null, turns: [] };
}

// ═══════════════════════════════════════════════════════════════════
// applySessionActivityEvent — exercises reduceSessionActivity internally
// ═══════════════════════════════════════════════════════════════════

describe("applySessionActivityEvent", () => {
  it("groups multiple edits to the same file into one per-turn entry", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "fix login",
    });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/App.tsx"],
      now: TS1 + 1,
    });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/App.tsx"],
      now: TS1 + 2,
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-idle", now: TS1 + 3 });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.turns).toHaveLength(1);
    expect(activity.turns[0]!.status).toBe("complete");
  });

  it("separates edits into different turns across agent-busy boundaries", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "first",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-idle", now: TS1 + 1 });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS2,
      note: "second",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-idle", now: TS2 + 1 });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.turns).toHaveLength(2);
  });

  it("tracks editingNowPath during file-editing and clears it on file-edited", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-busy", now: TS1, note: null });

    // file-editing sets the current path
    map = applySessionActivityEvent(map, SESSION_ID, { type: "file-editing", path: "/src/lib.ts" });
    expect(getActivity(map, SESSION_ID).editingNowPath).toBe("/src/lib.ts");

    // file-edited clears it
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/lib.ts"],
      now: TS1 + 2,
    });
    expect(getActivity(map, SESSION_ID).editingNowPath).toBeNull();
  });

  it("agent-idle ends the current turn", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "test",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-idle", now: TS1 + 10 });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.currentTurnId).toBeNull();
    expect(activity.turns[0]!.status).toBe("complete");
    expect(activity.turns[0]!.endedTs).toBe(TS1 + 10);
  });

  it("task-activated preserves turns and clears transient editing state", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "work",
    });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-editing",
      path: "/ws/a.ts",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "task-activated" });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.turns).toHaveLength(1);
    expect(activity.editingNowPath).toBeNull();
  });

  it("session-ended removes the session from the map", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "work",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "session-ended" });

    expect(map[SESSION_ID]).toBeUndefined();
  });

  it("records Pi RPC hunk metadata on diff-backed edits", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/lib.ts"],
      now: TS1,
      diffPayload: {
        before: "a\nb\n",
        after: "a\nB\n",
        source: "pi-rpc",
        toolCallId: "call_1",
        toolName: "edit",
        hunks: [
          {
            toolCallId: "call_1",
            toolName: "edit",
            path: "/src/lib.ts",
            beforeStartLine: 2,
            beforeEndLine: 2,
            afterStartLine: 2,
            afterEndLine: 2,
            oldText: "b",
            newText: "B",
            matchStatus: "exact",
          },
        ],
      },
    });

    const edit = getActivity(map, SESSION_ID).turns[0]!.files["/src/lib.ts"]!.edits[0]!;
    expect(edit.source).toBe("pi-rpc");
    expect(edit.toolCallId).toBe("call_1");
    expect(edit.hunks?.[0]?.beforeStartLine).toBe(2);
  });

  it("merges duplicate before/after edit records and preserves richer hunk metadata", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/lib.ts"],
      now: TS1,
      diffPayload: { before: "old", after: "new" },
    });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/lib.ts"],
      now: TS1 + 1,
      diffPayload: {
        before: "old",
        after: "new",
        source: "pi-rpc",
        hunks: [
          {
            path: "/src/lib.ts",
            beforeStartLine: 1,
            beforeEndLine: 1,
            afterStartLine: 1,
            afterEndLine: 1,
            oldText: "old",
            newText: "new",
          },
        ],
      },
    });

    const edits = getActivity(map, SESSION_ID).turns[0]!.files["/src/lib.ts"]!.edits;
    expect(edits).toHaveLength(1);
    expect(edits[0]!.source).toBe("pi-rpc");
    expect(edits[0]!.hunks).toHaveLength(1);
  });

  it("preserves same-turn same-file diff-record edits when their record IDs differ", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/lib.ts"],
      now: TS1,
      diffRecordId: "pi:7:tool-1:/src/lib.ts:first",
    });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/lib.ts"],
      now: TS1 + 1,
      diffRecordId: "pi:7:tool-1:/src/lib.ts:second",
    });

    const edits = getActivity(map, SESSION_ID).turns[0]!.files["/src/lib.ts"]!.edits;
    expect(edits).toHaveLength(2);
    expect(edits.map((edit) => edit.diffRecordId)).toEqual([
      "pi:7:tool-1:/src/lib.ts:first",
      "pi:7:tool-1:/src/lib.ts:second",
    ]);
  });

  it("deduplicates repeated notifications for the exact same diff record", () => {
    let map = emptyMap();
    for (let i = 0; i < 2; i += 1) {
      map = applySessionActivityEvent(map, SESSION_ID, {
        type: "file-edited",
        filePaths: ["/src/lib.ts"],
        now: TS1 + i,
        diffRecordId: "pi:7:tool-1:/src/lib.ts:same",
      });
    }

    const edits = getActivity(map, SESSION_ID).turns[0]!.files["/src/lib.ts"]!.edits;
    expect(edits).toHaveLength(1);
    expect(edits[0]!.ts).toBe(TS1 + 1);
  });

  it("handles multiple sessions independently", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, 1, { type: "agent-busy", now: TS1, note: "s1" });
    map = applySessionActivityEvent(map, 2, { type: "agent-busy", now: TS1, note: "s2" });

    expect(getActivity(map, 1).turns).toHaveLength(1);
    expect(getActivity(map, 2).turns).toHaveLength(1);
    expect(getActivity(map, 1).turns[0]!.promptPreview).toBe("s1");
    expect(getActivity(map, 2).turns[0]!.promptPreview).toBe("s2");
  });

  it("preserves existing session data when another session is updated", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, 1, { type: "agent-busy", now: TS1, note: "s1" });
    map = applySessionActivityEvent(map, 1, { type: "agent-idle", now: TS1 + 1 });
    map = applySessionActivityEvent(map, 2, { type: "agent-busy", now: TS2, note: "s2" });

    expect(getActivity(map, 1).turns).toHaveLength(1);
    expect(getActivity(map, 1).turns[0]!.status).toBe("complete");
    expect(getActivity(map, 2).turns).toHaveLength(1);
  });
});
