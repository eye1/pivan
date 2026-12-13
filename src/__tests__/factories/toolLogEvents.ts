import { vi } from "vitest";
import type { createTestStore } from "./store";
import { createPiRpcEventRouter } from "./sessionEventAdapterHarness";
import { sessionConnecting } from "../../features/session-interaction/state/piRpcSlice";
import type { PiRpcEventSetters } from "../../features/session-events/index";
import type { ToolLogOrigin } from "../../shared/toolLogOrigin";
export const origin: ToolLogOrigin = {
  workspaceRoot: "/ws",
  cwd: "/repos/project",
  values: { PIVAN_TASK_SCRATCH: "/ws/scratch.noindex/E0005/T1185" },
  sessionId: "actual-pi-session",
  toolCallId: "call",
};
export function router(result: ReturnType<typeof createTestStore>) {
  const setters: PiRpcEventSetters = {
    setCurrentModel: vi.fn(),
    setCurrentThinkingLevel: vi.fn(),
    setContextPct: vi.fn(),
    setSessionCost: vi.fn(),
    setSessionUsage: vi.fn(),
    setSessionCompactionCount: vi.fn(),
    setSessionUserMessageCount: vi.fn(),
    setTurnCount: vi.fn(),
    setAvailableModels: vi.fn(),
    setAllCommands: vi.fn(),
    setResumeSessions: vi.fn(),
    setInputText: vi.fn(),
    setSettingsData: vi.fn(),
    setTreeEntries: vi.fn(),
    setIsCompacting: vi.fn(),
    setCompactionLabel: vi.fn(),
    setConfirmedSessionName: vi.fn(),
    prepareSessionNameChange: vi.fn(),
    inputRef: { current: null },
  };
  result.dispatch(sessionConnecting("rpc"));
  return createPiRpcEventRouter({
    sessionId: "rpc",
    cockpitSessionId: null,
    workspaceRoot: "/ws",
    isCancelled: () => false,
    dispatch: result.dispatch,
    setters,
    runGitSync: vi.fn(),
    setRpcCommands: vi.fn(),
    setWorkspaceCommands: vi.fn(),
  });
}
