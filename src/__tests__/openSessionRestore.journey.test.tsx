import { act, render, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { beforeEach, expect, it, vi } from "vitest";
import { PiSessionShellProvider } from "../surfaces/PiSessionPanel";
import { SessionRestore } from "../app/SessionRestore";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { restoreOpenSessionsSet } from "../store/slices/uiPrefsSlice";
import {
  createTestStore,
  makeKanbanMetadata,
  makeKanbanScheduler,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { piRpcSendInput, piRpcStartSession } from "../services/piRpc";
import {
  createWorkspaceFile,
  scanCurrentWorkspace,
  writeWorkspaceFile,
} from "../services/workspace";
import { takeDutyLaunches } from "../services/duty";
import type { RememberedSession } from "../features/session-launch/domain/sessionRestore";

const ROOT = "/ws";
const PATH = "/history/restore.jsonl";
const KEY = `pivan.open-ai-sessions.${encodeURIComponent(ROOT)}`;

vi.mock("../services/piRpc", async (original) => ({
  ...(await original<typeof import("../services/piRpc")>()),
  piRpcStartSession: vi.fn(async () => 101),
  piRpcCloseSession: vi.fn(async () => undefined),
  piRpcLoadSessionActivity: vi.fn(async (sessionPath: string) => ({
    sessionPath,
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
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  scanCurrentWorkspace: vi.fn(),
  createWorkspaceFile: vi.fn(),
  writeWorkspaceFile: vi.fn(),
}));
vi.mock("../services/duty", () => ({
  listenDutyLaunchRequested: vi.fn(async () => () => undefined),
  takeDutyLaunches: vi.fn(async () => []),
  reportDutyLaunchFailed: vi.fn(async () => undefined),
  listenDutyChanged: vi.fn(async () => () => undefined),
  readDuty: vi.fn(async () => true),
}));
vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: vi.fn(async (id: string) => ({
    id,
    relativePath: `harness-prompts/${id}.md`,
    path: `pivan-bundled://harness-prompts/${id}.md`,
    content:
      id === "duty-session"
        ? "Duty for {{epicId}} {{epicSlug}} {{epicPath}} {{workspaceRoot}} {{assistantRules}}"
        : "Rules",
  })),
}));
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

function remember(entries: RememberedSession[]) {
  localStorage.setItem(
    KEY,
    JSON.stringify({ version: 1, workspaceRoot: ROOT, backendId: "previous", entries }),
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

it("opens an exact remembered history in the background, then forgets it on close", async () => {
  remember([
    { sessionId: "old", path: PATH, kind: "ordinary", label: "Remembered", status: "running" },
  ]);
  const store = createTestStore();
  store.dispatch(summaryRefreshed({ ...makePivanWorkspaceWithTasks([]), root: ROOT }));
  let shell!: ReturnType<typeof usePiSessionShell>;
  function Harness() {
    shell = usePiSessionShell();
    return <SessionRestore dutyLaunches={false} />;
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

it("schedules the after-reload check on a timer that rejects a foreign receiver", async () => {
  const delays: unknown[] = [];
  const timer = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", function (this: unknown, ...args: Parameters<typeof timer>) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    delays.push(args[1]);
    return timer(...args);
  });
  localStorage.setItem(
    KEY,
    JSON.stringify({
      version: 1,
      workspaceRoot: ROOT,
      backendId: "current",
      entries: [{ sessionId: "gone", path: PATH, kind: "ordinary", label: "Gone", status: "idle" }],
    }),
  );
  const store = createTestStore();
  store.dispatch(summaryRefreshed({ ...makePivanWorkspaceWithTasks([]), root: ROOT }));
  render(
    <Provider store={store} stabilityCheck="always">
      <PiSessionShellProvider>
        <SessionRestore dutyLaunches={false} />
      </PiSessionShellProvider>
    </Provider>,
  );

  try {
    await waitFor(() => expect(delays).toContain(20_000));
  } finally {
    vi.unstubAllGlobals();
  }
});

it("reopens a task history whose run was replaced without input", async () => {
  const entry: RememberedSession = {
    sessionId: "original",
    path: PATH,
    taskPath: "/ws/tasks/T0001",
    runId: "first-run",
    kind: "task",
    status: "running",
    label: "Original worker",
  };
  const workspace = makePivanWorkspaceWithTasks(
    [
      makeTaskSummary({
        path: entry.taskPath,
        statusText: "🟡 In progress",
        kanban: makeKanbanMetadata({
          scheduler: makeKanbanScheduler({ runId: "second-run", runState: "running" }),
        }),
      }),
    ],
    { root: ROOT },
  );
  remember([entry]);
  const store = createTestStore();
  store.dispatch(summaryRefreshed(workspace));
  let shell!: ReturnType<typeof usePiSessionShell>;
  function Harness() {
    shell = usePiSessionShell();
    return <SessionRestore dutyLaunches={false} />;
  }
  render(
    <Provider store={store} stabilityCheck="always">
      <PiSessionShellProvider>
        <Harness />
      </PiSessionShellProvider>
    </Provider>,
  );

  await waitFor(() =>
    expect(store.getState().piRpc.sessions[shell.tabs[0]?.sessionId]).toMatchObject({
      activeSessionPath: PATH,
      isRestoringSession: false,
    }),
  );
  expect(piRpcSendInput).not.toHaveBeenCalled();
});

it("reopens finished Kanban histories silently and explains a real thunk refusal for an unfinished one", async () => {
  const scenarios = [
    { label: "Done task", lifecycle: "✅ Done", status: "running" },
    { label: "Cancelled task", lifecycle: "❌ Cancelled", status: "idle" },
    { label: "Refused task", lifecycle: "🟡 In progress", status: "running" },
  ] as const;
  const entries = scenarios.map(({ label, status }, index): RememberedSession => ({
    sessionId: `old-${index}`,
    path: `/history/restore-${index}.jsonl`,
    taskPath: `/ws/tasks/T000${index + 1}`,
    runId: "saved-run",
    kind: "task",
    status,
    label,
  }));
  const workspace = makePivanWorkspaceWithTasks(
    scenarios.map(({ lifecycle }, index) =>
      makeTaskSummary({
        id: `T000${index + 1}`,
        path: entries[index].taskPath,
        statusText: lifecycle,
        kanban: makeKanbanMetadata({
          scheduler: makeKanbanScheduler({
            runId: index === 0 ? "another-run" : "saved-run",
            runState: index === 0 ? "succeeded" : "cancelled",
            piSession: `old-${index} cockpit:${index + 1}`,
            piSessionPath: entries[index].path,
          }),
        }),
      }),
    ),
    { root: ROOT },
  );
  remember(entries);
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(workspace);
  const store = createTestStore();
  store.dispatch(summaryRefreshed(workspace));
  let shell!: ReturnType<typeof usePiSessionShell>;
  function Harness() {
    shell = usePiSessionShell();
    return <SessionRestore dutyLaunches={false} />;
  }
  render(
    <Provider store={store} stabilityCheck="always">
      <PiSessionShellProvider>
        <Harness />
      </PiSessionShellProvider>
    </Provider>,
  );

  await waitFor(() => {
    expect(shell.tabs.map(({ label, resumeSessionPath }) => [label, resumeSessionPath])).toEqual(
      entries.slice(0, 2).map(({ label, path }) => [label, path]),
    );
    for (const tab of shell.tabs) {
      expect(store.getState().piRpc.sessions[tab.sessionId]).toMatchObject({
        activeSessionPath: tab.resumeSessionPath,
        isRestoringSession: false,
      });
    }
  });
  const notice = store
    .getState()
    .uiPrefs.notifications.find(({ id }) => id === "open-session-restore");
  expect(notice?.message).toContain(
    "Restored 2 AI sessions. Skipped 1: Refused task (Task is finalized, cancelled, already live, or has no recorded session to resume.)",
  );
  expect(scanCurrentWorkspace).toHaveBeenCalledExactlyOnceWith([entries[2].taskPath]);
  expect(piRpcStartSession).toHaveBeenCalledTimes(2);
  expect(piRpcSendInput).not.toHaveBeenCalled();
  expect(writeWorkspaceFile).not.toHaveBeenCalled();
  expect(createWorkspaceFile).not.toHaveBeenCalled();
});

it.each([
  ["restore on: the remembered conversation is the only Duty session", true, []],
  ["restore off: a fresh Duty session starts", false, [{ dutyEpicId: "E0007" }]],
])("%s", async (_case, restore, fresh) => {
  remember([{ sessionId: "old", path: PATH, kind: "epic", label: "Duty", status: "idle" }]);
  let placeTaken = false;
  let admit!: () => void;
  const admission = new Promise<void>((resolve) => (admit = resolve));
  vi.mocked(piRpcStartSession).mockImplementation(async (_id, _prompt, options) => {
    if (options?.sessionPath) await admission;
    placeTaken = true;
    return 101;
  });
  vi.mocked(takeDutyLaunches).mockImplementation(async () => (placeTaken ? [] : ["E0007"]));
  const store = createTestStore();
  store.dispatch(restoreOpenSessionsSet(restore));
  const epic = { id: "E0007", slug: "seven", path: `${ROOT}/epics/E0007-seven`, tasks: [] };
  store.dispatch(
    summaryRefreshed({
      ...makePivanWorkspaceWithTasks([]),
      root: ROOT,
      epics: [{ ...epic, statusText: "In progress" }],
    }),
  );
  render(
    <Provider store={store} stabilityCheck="always">
      <PiSessionShellProvider>
        <SessionRestore dutyLaunches />
      </PiSessionShellProvider>
    </Provider>,
  );

  if (restore) {
    await waitFor(() => expect(piRpcStartSession).toHaveBeenCalledTimes(1));
    expect(takeDutyLaunches).not.toHaveBeenCalled();
    await act(async () => admit());
  }
  await waitFor(() => expect(takeDutyLaunches).toHaveBeenCalled());
  await waitFor(() => expect(piRpcStartSession).toHaveBeenCalledTimes(1));
  const started = vi
    .mocked(piRpcStartSession)
    .mock.calls.flatMap(([, , options]) =>
      options?.dutyEpicId ? [{ dutyEpicId: options.dutyEpicId }] : [],
    );
  expect(started).toEqual(fresh);
});
