import { act, fireEvent, screen, waitFor } from "@testing-library/react";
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
import { processPiRpcFileEdited } from "../store/thunks/harnessThunks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { selectCockpitSessionFiles } from "../features/cockpit/state/cockpitSelectors";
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
      path: "tmp/E0005/T1179/source-worktree/src/example.ts",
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
    input: { path: "tmp/E0005/T1179/source-worktree/src/created.ts", content: "created content" },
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
      path: "tmp/E0005/T1179/source-worktree/src/failed.ts",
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
    input: { path: "tmp/E0005/T1179/source-worktree/src/unfinished.ts", content: "unfinished" },
    ts: 1009,
  },
];

describe("selected saved-session Cockpit Diff integration", () => {
  it("restores source edit/write list and inspectable content before any new edit, retaining harness filtering", async () => {
    // Native history keeps the transcript tail bounded while supplying recorded edits
    // from before that window. This companion is independently proven by the
    // persisted native history regression (not synthetic successful UI facts).
    io.history.mockResolvedValue({
      sessionPath: session.path,
      entries: [{ type: "text", delta: "Recent non-edit activity", ts: 5000 }],
      editEntries: entries,
    });
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 43, rpcSessionId: "rpc-other" }));
    store.dispatch(sessionConnecting("rpc-resume"));
    const lifetime = createLaunchLifetime();
    lifetime.ready();
    const sent: string[] = [];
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
            workspaceRoot: workspace.root,
          }),
        sendRaw: async (json) => {
          const command: string = JSON.parse(json).type;
          sent.push(command);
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
    expect(sent).toEqual(["get_state", "get_messages"]);
    expect(
      selectCockpitSessionFiles(store.getState())
        .map((file) => file.path)
        .sort(),
    ).toEqual([
      "/ws/tmp/E0005/T1179/source-worktree/src/created.ts",
      "/ws/tmp/E0005/T1179/source-worktree/src/example.ts",
    ]);
    await loadSelectedResumeSessionState({
      dispatch: store.dispatch,
      rpcSessionId: "rpc-resume",
      cockpitSessionId: 42,
      session,
      workspace,
      workspaceRoot: workspace.root,
    });
    expect(selectCockpitSessionFiles(store.getState()).every((file) => file.editCount === 1)).toBe(
      true,
    );
    expect(store.getState().harness.sessionActivity[42].currentTurnId).toBeNull();
    expect(store.getState().harness.sessionActivity[43]).toBeUndefined();
    expect(
      selectCockpitSessionFiles(store.getState()).find((file) => file.path.endsWith("example.ts"))
        ?.edits[0],
    ).toMatchObject({ before: "exact old", after: "exact new" });
    renderWithProviders(
      <PiSessionShellContext.Provider
        value={createPiSessionShellMock({ canOpenPiSession: false }).value}
      >
        <TaskCockpitPane />
      </PiSessionShellContext.Provider>,
      { store },
    );
    fireEvent.click(screen.getByRole("button", { name: /^Diff/ }));
    const list = screen.getByLabelText("Session diff files");
    expect(list).toHaveTextContent("example.ts");
    expect(list).toHaveTextContent("created.ts");
    expect(list).not.toHaveTextContent("checklist.md");
    expect(list).not.toHaveTextContent("failed.ts");
    await waitFor(() => expect(screen.getByText("created content")).toBeInTheDocument());
    expect(screen.getByText(/exact result diff was not available/)).toBeInTheDocument();
    act(() => fireEvent.click(screen.getByRole("button", { name: "Task harness" })));
    expect(list).toHaveTextContent("checklist.md");
    await act(async () => {
      await store
        .dispatch(
          processPiRpcFileEdited({
            sessionId: 42,
            rpcSessionId: "rpc-resume",
            filePath: "/ws/tmp/E0005/T1179/source-worktree/src/example.ts",
            diffPayload: {
              before: "exact new",
              after: "live content",
              source: "pi-rpc-tool-result-diff",
            },
            toolCallId: "live-edit",
            toolName: "edit",
          }),
        )
        .unwrap();
    });
    expect(
      selectCockpitSessionFiles(store.getState()).find((file) => file.path.endsWith("example.ts"))
        ?.editCount,
    ).toBe(2);
    expect(list).toHaveTextContent("created.ts");
    act(() => store.dispatch(userLiveSessionChanged(43)));
    expect(selectCockpitSessionFiles(store.getState())).toEqual([]);
    expect(screen.getByText("No captured edits in enabled categories.")).toBeInTheDocument();
  });

  it("keeps empty and failed-only edit history empty without treating the transcript as edits", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 42, rpcSessionId: "rpc-resume" }));
    store.dispatch(userLiveSessionChanged(42));
    for (const history of [
      [],
      entries.filter(
        (entry) =>
          (entry.type === "tool-use" && entry.id === "failed") ||
          (entry.type === "tool-result" && entry.isError),
      ),
    ]) {
      io.history.mockResolvedValue({
        sessionPath: session.path,
        entries: history,
        editEntries: [],
      });
      await loadSelectedResumeSessionState({
        dispatch: store.dispatch,
        rpcSessionId: "rpc-resume",
        cockpitSessionId: 42,
        session,
        workspace,
        workspaceRoot: workspace.root,
      });
      expect(selectCockpitSessionFiles(store.getState())).toEqual([]);
    }
  });
});
