import { screen } from "@testing-library/react";
import {
  sessionConnecting,
  sessionConnected,
} from "../features/session-interaction/state/piRpcSlice";
import { describe, expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { loadSelectedResumeSessionState } from "../store/thunks/piResumeSessionThunks";
import { launchOrdinarySession } from "../features/session-launch/application/ordinary";
import { createLaunchLifetime } from "../features/session-launch/application/lifetime";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { handlePiRpcResponse } from "../features/session-events/application/response";
import { createSessionFacts } from "../features/session-events/events/factsAdapter";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import { renderWithProviders } from "./test-utils";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

const io = vi.hoisted(() => ({ history: vi.fn() }));
vi.mock("../services/piRpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/piRpc")>()),
  piRpcLoadSessionActivity: (...args: unknown[]) => io.history(...args),
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

const workspace = makeWorkspaceSummary({ root: "/ws" });
const session = { id: "saved", path: "/sessions/saved.jsonl", label: "Saved work", timestamp: "" };
const entries: PiRpcActivityEntry[] = [
  { type: "user-input", text: "Change source", ts: 1000 },
  {
    type: "tool-use",
    id: "edit",
    name: "edit",
    input: {
      path: "scratch.noindex/E0005/T1179/source-worktree/src/example.ts",
      edits: [{ oldText: "old", newText: "new" }],
    },
    ts: 1001,
  },
  {
    type: "tool-result",
    toolUseId: "edit",
    toolName: "edit",
    content: "ok",
    isError: false,
    ts: 1002,
    diffPayload: { before: "exact old", after: "exact new", source: "pi-rpc-tool-result-diff" },
  },
  {
    type: "tool-use",
    id: "write",
    name: "write",
    input: {
      path: "scratch.noindex/E0005/T1179/source-worktree/src/created.ts",
      content: "created content",
    },
    ts: 1003,
  },
  {
    type: "tool-result",
    toolUseId: "write",
    toolName: "write",
    content: "ok",
    isError: false,
    ts: 1004,
  },
  {
    type: "tool-use",
    id: "harness",
    name: "edit",
    input: { path: "epics/E0005/T1179/checklist.md", oldText: "pending", newText: "complete" },
    ts: 1005,
  },
  {
    type: "tool-result",
    toolUseId: "harness",
    toolName: "edit",
    content: "ok",
    isError: false,
    ts: 1006,
  },
  {
    type: "tool-use",
    id: "failed",
    name: "edit",
    input: {
      path: "scratch.noindex/E0005/T1179/source-worktree/src/failed.ts",
      oldText: "bad",
      newText: "wrong",
    },
    ts: 1007,
  },
  {
    type: "tool-result",
    toolUseId: "failed",
    toolName: "edit",
    content: "failed",
    isError: true,
    ts: 1008,
  },
  {
    type: "tool-use",
    id: "unfinished",
    name: "write",
    input: {
      path: "scratch.noindex/E0005/T1179/source-worktree/src/unfinished.ts",
      content: "unfinished",
    },
    ts: 1009,
  },
];

describe("selected saved-session inline diff integration", () => {
  it("keeps recorded tool-result diffs inline on the resumed rows and offers no cockpit Diff tab", async () => {
    io.history.mockResolvedValue({ sessionPath: session.path, entries });
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(sessionConnecting("rpc-resume"));
    const lifetime = createLaunchLifetime();
    lifetime.ready();
    await launchOrdinarySession(
      { sessionId: "rpc-resume", sessionName: "Saved work", resume: "selected" },
      lifetime,
      {
        start: async () => 42,
        name: vi.fn(),
        configure: async () => [],
        restore: async () => {},
        connected: (cockpitSessionId) => {
          store.dispatch(sessionConnected("rpc-resume"));
          store.dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: "rpc-resume" }));
          store.dispatch(userLiveSessionChanged(cockpitSessionId));
        },
        resumeSelected: (cockpitSessionId) =>
          loadSelectedResumeSessionState({
            dispatch: store.dispatch,
            rpcSessionId: "rpc-resume",
            cockpitSessionId,
            session,
            workspace,
          }),
        sendRaw: async (json) => {
          const command: string = JSON.parse(json).type;
          handlePiRpcResponse({
            payload: {
              sessionId: "rpc-resume",
              command,
              success: true,
              data:
                command === "get_state"
                  ? { sessionFile: session.path, sessionName: "Saved work", isStreaming: false }
                  : { messages: [] },
            },
            sessionId: "rpc-resume",
            facts: createSessionFacts(store.dispatch),
            present: vi.fn(),
            effects: { refreshSnapshot: vi.fn(), refreshCommands: vi.fn() },
          });
        },
        recordInitialPrompt: vi.fn(),
        running: vi.fn(),
        sendPrompt: vi.fn(),
        failed: (error) => {
          throw error;
        },
      },
    );
    const log = store.getState().piRpc.sessions["rpc-resume"].activityLog;
    const edit = log.find((entry) => entry.type === "tool-result" && entry.toolUseId === "edit");
    expect(edit).toMatchObject({ diffPayload: { before: "exact old", after: "exact new" } });
    const write = log.find((entry) => entry.type === "tool-result" && entry.toolUseId === "write");
    expect(write).toBeDefined();
    expect(write).not.toHaveProperty("diffPayload");

    renderWithProviders(
      <PiSessionShellContext.Provider
        value={createPiSessionShellMock({ canOpenPiSession: false }).value}
      >
        <TaskCockpitPane />
      </PiSessionShellContext.Provider>,
      { store },
    );
    expect(screen.getByRole("button", { name: /^Session/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Diff/ })).not.toBeInTheDocument();
  });
});
