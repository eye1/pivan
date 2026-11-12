import { expect, it } from "vitest";
import { rememberToolInfo, takeToolInfo } from "../features/session-events/domain/toolMetadata";
import { deriveLargestExactFileReads } from "../features/cockpit/domain/cockpitGeneral";
import { createTestStore } from "./factories/store";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcActivityEntry } from "../shared/piActivity";

it("aggregates origin-bound live/compact saved reads without losing real read multiplicity", () => {
  const store = createTestStore();
  store.dispatch(piRpcSlice.actions.sessionConnecting("rpc"));
  const info = new Map();
  const input = { path: "docs/file with spaces.md" };
  rememberToolInfo(info, {
    id: "live",
    name: "read",
    input,
    filePath: "/origin/docs/file with spaces.md",
  });
  // Native output updates may repeat raw arguments; don't revoke the known origin.
  rememberToolInfo(info, { id: "live", name: "read", input });
  const tool = takeToolInfo(info, "live")!;
  store.dispatch(
    piRpcSlice.actions.toolUseStarted({ sessionId: "rpc", id: "live", name: "read", input }),
  );
  store.dispatch(
    piRpcSlice.actions.toolUseEnded({
      sessionId: "rpc",
      toolUseId: "live",
      toolName: tool.name,
      filePath: tool.filePath,
      content: "x".repeat(2560),
      isError: false,
    }),
  );
  // Replay of the same native receipt is already rejected by the ingestion owner.
  store.dispatch(
    piRpcSlice.actions.toolUseEnded({
      sessionId: "rpc",
      toolUseId: "live",
      toolName: tool.name,
      filePath: tool.filePath,
      content: "x".repeat(2560),
      isError: false,
    }),
  );
  const log: PiRpcActivityEntry[] = [
    ...store.getState().piRpc.sessions.rpc.activityLog,
    {
      type: "compact",
      id: "saved-result",
      toolUseId: "saved-read",
      originalType: "tool-result",
      title: "Result: read",
      toolName: "read",
      filePath: "/origin/./docs//file with spaces.md",
      exactResultBytes: 2560,
      ts: 2,
    },
    {
      type: "tool-result",
      toolUseId: "other-root",
      toolName: "read",
      filePath: "/other/docs/file with spaces.md",
      exactResultBytes: 6000,
      content: "",
      isError: false,
      ts: 3,
    },
    {
      type: "tool-result",
      toolUseId: "unknown-base",
      toolName: "read",
      filePath: "docs/file with spaces.md",
      exactResultBytes: 6000,
      content: "",
      isError: false,
      ts: 4,
    },
  ];
  const model = deriveLargestExactFileReads(log, null);
  expect(model.rows).toHaveLength(3);
  expect(
    model.rows.find((row) => row.filePath === "/origin/docs/file with spaces.md"),
  ).toMatchObject({ bytes: 5120, readCount: 2, id: "file-read:/origin/docs/file with spaces.md" });
  expect(model).toMatchObject({
    completedReadCount: 4,
    exactReadCount: 3,
    totalExactBytes: 17120,
    unavailableReadCount: 0,
    belowThresholdExactReadCount: 0,
  });
  expect(deriveLargestExactFileReads(log, 1).rows).toHaveLength(1);
});

it("normalizes the aggregate identity without rewriting the actual opener path", () => {
  const model = deriveLargestExactFileReads(
    ["/ws/./src/file.md", "/ws/src/file.md"].map((filePath, index) => ({
      type: "tool-result",
      toolUseId: `read-${index}`,
      toolName: "read",
      filePath,
      content: "",
      exactResultBytes: 2560,
      isError: false,
      ts: index,
    })),
    null,
  );
  expect(model.rows).toHaveLength(1);
  expect(model.rows[0]).toMatchObject({
    filePath: "/ws/./src/file.md",
    id: "file-read:/ws/src/file.md",
    bytes: 5120,
    readCount: 2,
  });
});

it("never infers a base or folds case, parent traversal or different roots", () => {
  const paths = [
    "/one/File.md",
    "/one/file.md",
    "/two/file.md",
    "file.md",
    "./file.md",
    "/one/link/../file.md",
  ];
  const model = deriveLargestExactFileReads(
    paths.map((filePath, index) => ({
      type: "tool-result",
      toolUseId: `read-${index}`,
      toolName: "read",
      filePath,
      content: "",
      exactResultBytes: 5121,
      isError: false,
      ts: index,
    })),
    null,
  );
  expect(model.rows).toHaveLength(paths.length);
  expect(model.totalExactBytes).toBe(5121 * paths.length);
});
