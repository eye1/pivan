import { act, render, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { expect, it, vi } from "vitest";
import { PiSessionShellProvider } from "../surfaces/PiSessionPanel";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { useOpenSessionRestore } from "../features/session-launch/hooks/useOpenSessionRestore";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makePivanWorkspaceWithTasks } from "./factories/index";
import { piRpcSendInput } from "../services/piRpc";

const ROOT = "/ws";
const PATH = "/history/restore.jsonl";
const KEY = `pivan.open-ai-sessions.${encodeURIComponent(ROOT)}`;

vi.mock("../services/piRpc", async (original) => ({
  ...(await original<typeof import("../services/piRpc")>()),
  piRpcStartSession: vi.fn(async () => 101),
  piRpcCloseSession: vi.fn(async () => undefined),
  piRpcLoadSessionActivity: vi.fn(async () => ({
    sessionPath: PATH,
    entries: [{ type: "user-input", text: "go", ts: 1 }],
  })),
  piRpcResolveSessionPath: vi.fn(async (path: string) => path),
  piRpcSendInput: vi.fn(async () => undefined),
  piRpcSendRaw: vi.fn(async () => undefined),
  piRpcSendRawAndWaitForResponse: vi.fn(async () => undefined),
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async (sessionId: string, json: string) => ({
    sessionId,
    command: JSON.parse(json).type,
    success: true,
    data: { model: { provider: "fixture", id: "saved" }, thinkingLevel: "off", levels: ["off"] },
  })),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({ settings: {} })),
}));
vi.mock("../services/frontendRecovery", () => ({
  readNativeProcessId: vi.fn(async () => "current"),
}));
vi.mock("../services/piRpcRefresh", () => ({ refreshPiRpcSessionSnapshot: vi.fn() }));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
  reportDevBridgeResult: vi.fn(async () => undefined),
}));
vi.mock("../features/session-launch/ui/PiSessionShellPresentation", () => ({
  PiSessionHarnessStack: ({
    tabs,
    onResponseListenerReady,
  }: {
    tabs: { sessionId: string }[];
    onResponseListenerReady: (sessionId: string) => void;
  }) => {
    for (const tab of tabs) onResponseListenerReady(tab.sessionId);
    return null;
  },
  PiSessionHarnessDock: () => null,
  PiSessionsSidebarPane: () => null,
}));

it("opens an exact remembered history in the background, then forgets it on close", async () => {
  localStorage.clear();
  localStorage.setItem(
    KEY,
    JSON.stringify({
      version: 1,
      workspaceRoot: ROOT,
      backendId: "previous",
      entries: [
        { sessionId: "old", path: PATH, kind: "ordinary", label: "Remembered", status: "running" },
      ],
    }),
  );
  const store = createTestStore();
  store.dispatch(summaryRefreshed({ ...makePivanWorkspaceWithTasks([]), root: ROOT }));
  let shell!: ReturnType<typeof usePiSessionShell>;
  function Harness() {
    shell = usePiSessionShell();
    useOpenSessionRestore({ restoreTask: async () => null });
    return null;
  }
  render(
    <Provider store={store} stabilityCheck="always">
      <PiSessionShellProvider>
        <Harness />
      </PiSessionShellProvider>
    </Provider>,
  );

  await waitFor(() => expect(shell.tabs).toHaveLength(1));
  const sessionId = shell.tabs[0].sessionId;
  await waitFor(() =>
    expect(piRpcSendInput).toHaveBeenCalledExactlyOnceWith(
      sessionId,
      "Continue from where you left off.",
    ),
  );
  const { pendingPiRpcSessionId, liveCockpitSessionId } = store.getState().harness;
  expect(pendingPiRpcSessionId).toBeNull();
  expect(liveCockpitSessionId).toBeNull();
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem(KEY)!).entries).toEqual([
      expect.objectContaining({ sessionId, path: PATH }),
    ]),
  );

  await act(() => shell.closePiSession(sessionId));
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({
      backendId: "current",
      entries: [],
    }),
  );
});
