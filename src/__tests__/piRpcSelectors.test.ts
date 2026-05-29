import { describe, expect, it } from "vitest";
import { diffRecordUpserted } from "../store/slices/diffRecordsSlice";
import {
  sessionConnecting,
  toolUseEnded,
  toolUseStarted,
  turnRunning,
  userInputSent,
} from "../store/slices/piRpcSlice";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  selectLiveSessionCounters,
  selectLiveSessionReadFiles,
  selectPiRpcActivityLogForSession,
} from "../store/selectors/piRpcSelectors";
import { createTestStore } from "./factories/store";
import type { RootState } from "../store/store";

describe("piRpcSelectors", () => {
  it("hydrates tool-result diff payloads from canonical diff records", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(
      diffRecordUpserted({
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
      }),
    );
    store.dispatch(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "edit",
        filePath: "/src/a.ts",
        diffRecordId: "pi:1:tool-1:/src/a.ts",
      }),
    );

    const [entry] = selectPiRpcActivityLogForSession(store.getState() as RootState, "sid-1");

    expect(entry.type).toBe("tool-result");
    expect(entry).toMatchObject({
      diffRecordId: "pi:1:tool-1:/src/a.ts",
      diffPayload: {
        before: "old",
        after: "new",
        source: "pi-rpc-tool-result-diff",
        toolCallId: "tool-1",
        toolName: "edit",
      },
    });
  });

  it("selects live-session read files and counters through numeric cockpit session mapping", () => {
    const store = createTestStore({
      workspace: {
        summary: { root: "/workspace", epics: [], repos: [] },
        directoryEntries: {},
        expandedPaths: [],
        loadingDirectories: [],
        projectSelectedPath: null,
      },
    });
    store.dispatch(sessionConnecting("rpc-1"));
    store.dispatch(turnRunning("rpc-1"));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 123, rpcSessionId: "rpc-1" }));
    store.dispatch(userLiveSessionChanged(123));
    store.dispatch(userInputSent({ sessionId: "rpc-1", text: "read this" }));
    store.dispatch(
      toolUseStarted({
        sessionId: "rpc-1",
        id: "read-1",
        name: "read",
        input: { path: "src/App.tsx" },
      }),
    );
    store.dispatch(
      toolUseEnded({
        sessionId: "rpc-1",
        toolUseId: "read-1",
        toolName: "read",
        filePath: "src/App.tsx",
        content: "hello",
        isError: false,
      }),
    );

    expect(selectLiveSessionCounters(store.getState() as RootState)).toMatchObject({
      reads: 1,
      messages: 1,
    });
    expect(selectLiveSessionReadFiles(store.getState() as RootState)[0]).toMatchObject({
      path: "/workspace/src/App.tsx",
      displayPath: "src/App.tsx",
      readCount: 1,
    });
  });
});
