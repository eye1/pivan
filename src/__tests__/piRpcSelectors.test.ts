import { describe, expect, it } from "vitest";
import { diffRecordUpserted } from "../store/slices/diffRecordsSlice";
import { sessionConnecting, toolUseEnded } from "../store/slices/piRpcSlice";
import { selectPiRpcActivityLogForSession } from "../store/selectors/piRpcSelectors";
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
});
