import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { createPiRpcEventRouter } from "./factories/sessionEventAdapterHarness";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import { StreamingToolCallCard } from "../features/session-interaction/ui/StreamingToolCallCard";
import { sessionConnecting } from "../features/session-interaction/state/piRpcSlice";
import { openFile } from "../features/editor/commands";
import { logSnapshot, userOpenLogPreview } from "../features/editor/state/logPreviewThunks";
import {
  logPreviewOpened,
  logSnapshotReceived,
  userTabClosed,
  userTabActivated,
  logAutoRefreshChanged,
} from "../features/editor/state/tabsSlice";
import { LogPreview, LogPreviewToolbar } from "../features/editor/ui/LogPreview";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import { useAppSelector } from "../store/hooks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { ToolLogOrigin } from "../shared/toolLogOrigin";
import type { LogTailSnapshot } from "../shared/logTail";
import type { PiRpcEventSetters } from "../features/session-events/index";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
const invoke = vi.hoisted(() => vi.fn());
const windowDisplayed = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../services/window", () => ({ isWindowDisplayed: windowDisplayed }));
const origin: ToolLogOrigin = {
  workspaceRoot: "/ws",
  cwd: "/repos/project",
  values: { PIVAN_TASK_SCRATCH: "/ws/scratch.noindex/E0005/T1185" },
  sessionId: "actual-pi-session",
  toolCallId: "call",
};
const snapshot = (
  text = "first\nlast",
  path = "/ws/scratch.noindex/E0005/T1185/log.txt",
): LogTailSnapshot => ({
  state: "ready",
  message: null,
  path,
  text,
  size: new TextEncoder().encode(text).length,
  start: 0,
  version: "device:inode",
  omittedPrefix: false,
});
function store() {
  const result = createTestStore();
  result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  return result;
}
function PreviewHost() {
  const tab = useAppSelector(selectActiveTab);
  return tab?.kind === "log-preview" ? (
    <>
      <LogPreviewToolbar tab={tab} />
      <LogPreview key={tab.lifetime} tab={tab} />
    </>
  ) : (
    <div>No preview</div>
  );
}
function router(result: ReturnType<typeof store>) {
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
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const resizeObservers: TestResizeObserver[] = [];
class TestResizeObserver implements ResizeObserver {
  constructor(private callback: ResizeObserverCallback) {
    resizeObservers.push(this);
  }
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  notify() {
    this.callback([], this);
  }
}
beforeEach(() => {
  resizeObservers.length = 0;
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  invoke.mockReset();
  windowDisplayed.mockReset().mockResolvedValue(true);
  invoke.mockImplementation(async (command: string) => {
    if (command === "pi_rpc_send_raw") return undefined;
    if (command === "read_workspace_file") return "normal text";
    if (command !== "read_log_tail") throw new Error(`Unexpected IO: ${command}`);
    return snapshot();
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("outside log handoff", () => {
  it("hands off a rejected explicit open once without a tab or recent entry", async () => {
    const result = store();
    invoke.mockImplementation(async (command: string) => {
      if (command === "read_log_tail")
        return { ...snapshot("", "/outside/build.log"), state: "rejected", message: "outside" };
      if (command === "open_outside_preview_in_default_app") return true;
      throw new Error(`Unexpected IO: ${command}`);
    });
    await result.dispatch(openFile({ path: "/outside/build.log", source: "project" }));
    expect(invoke).toHaveBeenCalledWith("open_outside_preview_in_default_app", {
      workspace: "/ws",
      path: "/outside/build.log",
      log: true,
    });
    expect(result.getState().tabs.order).toHaveLength(0);
    expect(result.getState().recents.entries).toHaveLength(0);
  });
  it("never performs fallback from passive snapshot reads", async () => {
    invoke.mockResolvedValue({ ...snapshot(), state: "rejected", message: "outside" });
    await logSnapshot("/ws", "/outside/build.log");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("read_log_tail", {
      request: { workspace: "/ws", path: "/outside/build.log" },
    });
  });
  it("does not hand off after a newer user navigation", async () => {
    const result = store();
    let finish!: (value: LogTailSnapshot) => void;
    invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = result.dispatch(openFile({ path: "/outside/build.log", source: "project" }));
    result.dispatch(userTabActivated(null));
    finish({ ...snapshot("", "/outside/build.log"), state: "rejected", message: "outside" });
    await pending;
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe("production tool event → shared rendering → editor command", () => {
  it.each(["Session", "Debug"] as const)(
    "%s renders frozen variable input and independent output links without modifying text",
    async (surface) => {
      const result = store(),
        events = router(result);
      const command = 'test > "$PIVAN_TASK_SCRATCH/log.txt" 2>&1';
      events.handleToolUse({ sessionId: "rpc", id: "call", name: "bash", input: { command } });
      events.handleToolOutputUpdate({
        sessionId: "rpc",
        toolUseId: "call",
        partialResult: {
          content: [{ type: "text", text: "Full output: /tmp/independent.log\n" }],
          details: { pivanOrigin: origin },
        },
      });
      const log = result.getState().piRpc.sessions.rpc.activityLog;
      const { container, rerender } = renderWithProviders(
        surface === "Session" ? (
          <ActivityFeed activityLog={log} isRunning />
        ) : (
          <>
            {log.map((entry, i) => (
              <ActivityEntry key={i} entry={entry} isStreaming={false} />
            ))}
          </>
        ),
        { store: result },
      );
      expect(container.querySelector(".pi-bash-command")?.textContent).toBe(`$ ${command}`);
      expect(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/log.txt"' })).toBeTruthy();
      expect(screen.getByRole("button", { name: "/tmp/independent.log" })).toBeTruthy();
      expect(result.getState().tabs.order).toHaveLength(0);
      expect(invoke).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/log.txt"' }));
      await act(flush);
      expect(invoke).toHaveBeenCalledWith("read_workspace_file", {
        path: "/ws/scratch.noindex/E0005/T1185/log.txt",
      });
      const tab = selectActiveTab(result.getState());
      expect(tab).toMatchObject({
        kind: "project-file",
        isReadOnly: false,
        isDirty: false,
        content: "normal text",
      });
      expect(invoke).not.toHaveBeenCalledWith("read_log_tail", expect.anything());
      fireEvent.click(screen.getByRole("button", { name: "/tmp/independent.log" }));
      await act(flush);
      expect(invoke).toHaveBeenCalledWith("read_log_tail", {
        request: { workspace: "/ws", path: "/tmp/independent.log" },
      });
      expect(selectActiveTab(result.getState())).toMatchObject({
        kind: "log-preview",
        autoRefresh: true,
        isReadOnly: true,
      });
      events.handleToolResult({
        sessionId: "rpc",
        toolUseId: "call",
        content: "Full output: /tmp/independent.log",
        isError: false,
      });
      const completed = result.getState().piRpc.sessions.rpc.activityLog;
      rerender(
        surface === "Session" ? (
          <ActivityFeed activityLog={completed} isRunning={false} />
        ) : (
          <>
            {completed.map((entry, i) => (
              <ActivityEntry key={i} entry={entry} isStreaming={false} />
            ))}
          </>
        ),
      );
      expect(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/log.txt"' })).toBeTruthy();
      expect(screen.getByRole("button", { name: "/tmp/independent.log" })).toBeTruthy();
      await act(async () => {
        await result.dispatch(
          openFile({ path: "/ws/scratch.noindex/E0005/T1185/log.txt", source: "project" }),
        );
      });
      expect(result.getState().tabs.order).toHaveLength(2);
      expect(selectActiveTab(result.getState())?.id).toBe(tab?.id);
      expect(invoke.mock.calls).toEqual([
        ["read_workspace_file", { path: "/ws/scratch.noindex/E0005/T1185/log.txt" }],
        ["read_log_tail", { request: { workspace: "/ws", path: "/tmp/independent.log" } }],
        [
          "pi_rpc_send_raw",
          {
            sessionId: "rpc",
            json: expect.stringMatching(
              /^\{"type":"get_session_stats","id":"context-usage-\d+"\}$/,
            ),
          },
        ],
        ["read_workspace_file", { path: "/ws/scratch.noindex/E0005/T1185/log.txt" }],
      ]);
    },
  );
  it.each(["Session", "Debug"] as const)(
    "%s resolves ordinary inputs from origin-only and final facts with activation-only IO",
    async (surface) => {
      const result = store(),
        events = router(result);
      const command =
        'tail /tmp/literal.log "$PIVAN_TASK_SCRATCH/input.log" /tmp/literal.log /tmp/plain.txt > /tmp/destination.py';
      const view = () => {
        const log = result.getState().piRpc.sessions.rpc.activityLog;
        return surface === "Session" ? (
          <ActivityFeed activityLog={log} isRunning />
        ) : (
          <>
            {log.map((entry, i) => (
              <ActivityEntry key={i} entry={entry} isStreaming={false} />
            ))}
          </>
        );
      };
      events.handleToolUse({ sessionId: "rpc", id: "call", name: "bash", input: { command } });
      const { container, rerender } = renderWithProviders(view(), { store: result });
      expect(screen.getAllByRole("button", { name: "/tmp/literal.log" })).toHaveLength(2);
      expect(screen.queryByRole("button", { name: '"$PIVAN_TASK_SCRATCH/input.log"' })).toBeNull();
      expect(screen.getByText('"$PIVAN_TASK_SCRATCH/input.log"').getAttribute("title")).toBe(
        "Can't tell which file this is: its path is set while the command runs.",
      );
      events.handleToolOutputUpdate({
        sessionId: "rpc",
        toolUseId: "call",
        partialResult: { content: [], details: { pivanOrigin: origin, pivanOriginOnly: true } },
      });
      rerender(view());
      expect(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/input.log"' })).toBeTruthy();
      expect(screen.getByRole("button", { name: "/tmp/destination.py" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "/tmp/plain.txt" })).toBeNull();
      expect(container.querySelector(".pi-bash-command")?.textContent).toBe(`$ ${command}`);
      expect(invoke).not.toHaveBeenCalled();
      invoke.mockImplementation(async (name: string) =>
        name === "read_log_tail"
          ? snapshot("ordinary input", "/ws/scratch.noindex/E0005/T1185/input.log")
          : undefined,
      );
      fireEvent.click(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/input.log"' }));
      await act(flush);
      expect(invoke).toHaveBeenCalledWith("read_log_tail", {
        request: { workspace: "/ws", path: "/ws/scratch.noindex/E0005/T1185/input.log" },
      });
      expect(selectActiveTab(result.getState())).toMatchObject({
        kind: "log-preview",
        autoRefresh: true,
        isReadOnly: true,
        isDirty: false,
        content: "",
      });
      events.handleToolResult({
        sessionId: "rpc",
        toolUseId: "call",
        content: "Saved /tmp/output.jsonl",
        isError: false,
      });
      rerender(view());
      expect(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/input.log"' })).toBeTruthy();
      expect(screen.getByRole("button", { name: "/tmp/output.jsonl" })).toBeTruthy();
      const log = result.getState().piRpc.sessions.rpc.activityLog;
      const call = log.find((entry) => entry.type === "tool-use")!;
      rerender(<ActivityEntry entry={call} isStreaming={false} />);
      expect(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/input.log"' })).toBeTruthy();
    },
  );
  it.each([
    ["Session", "origin-only", "reported"],
    ["Debug", "origin-only", "reported"],
    ["Session", "final", "reported"],
    ["Debug", "final", "reported"],
    ["Session", "origin-only", "legacy"],
    ["Debug", "origin-only", "legacy"],
    ["Session", "final", "legacy"],
    ["Debug", "final", "legacy"],
  ] as const)(
    "%s resolves every repeated scratch occurrence from %s facts (%s) without cross-call contamination",
    async (surface, delivery, pattern) => {
      const result = store(),
        events = router(result);
      const command =
        pattern === "reported"
          ? 'cd "$PIVAN_SOURCE_WORKTREE" && gh run view 37820759569 --job 113461094810 --log-failed > "${PIVAN_TASK_SCRATCH}/hosted-clippy-repair-1.log" 2>&1 && rg -n --max-columns 180 \'error|after|clippy|scoped.rs\' "${PIVAN_TASK_SCRATCH}/hosted-clippy-repair-1.log" | tail -n 22'
          : 'cd "$PIVAN_SOURCE_WORKTREE" && npx prettier file.ts > "${PIVAN_TASK_SCRATCH}/format.log" 2>&1\n' +
            'cd "$PIVAN_SOURCE_WORKTREE" && npx eslint file.ts > "$PIVAN_TASK_SCRATCH/lint.log"; printf \'exit=%s\\n\' "$?"; tail "${PIVAN_TASK_SCRATCH}/lint.log"';
      const second =
        'some-new-cli > "$PIVAN_TASK_SCRATCH/captures.log"; result=$?; another-new-cli "$PIVAN_TASK_SCRATCH/captures.log"';
      const firstPaths =
        pattern === "reported"
          ? Array(2).fill("/ws/scratch.noindex/E0005/T1185/hosted-clippy-repair-1.log")
          : [
              "/ws/scratch.noindex/E0005/T1185/format.log",
              "/ws/scratch.noindex/E0005/T1185/lint.log",
              "/ws/scratch.noindex/E0005/T1185/lint.log",
            ];
      const firstOrigin = {
        ...origin,
        values: { ...origin.values, PIVAN_SOURCE_WORKTREE: "/worktrees/one" },
      };
      const secondOrigin = {
        ...origin,
        toolCallId: "call-b",
        values: { PIVAN_TASK_SCRATCH: "/ws/scratch.noindex/E0005/T1267" },
      };
      const view = () => {
        const log = result.getState().piRpc.sessions.rpc.activityLog;
        return surface === "Session" ? (
          <ActivityFeed activityLog={log} isRunning />
        ) : (
          <>
            {log.map((entry, i) => (
              <ActivityEntry key={i} entry={entry} isStreaming={false} />
            ))}
          </>
        );
      };
      for (const [id, input] of [
        ["call", command],
        ["call-b", second],
      ])
        events.handleToolUse({ sessionId: "rpc", id, name: "bash", input: { command: input } });
      const { container, rerender } = renderWithProviders(view(), { store: result });
      expect(container.querySelectorAll(".tool-log-unresolved")).toHaveLength(
        firstPaths.length + 2,
      );
      events.handleToolOutputUpdate({
        sessionId: "rpc",
        toolUseId: "call-b",
        partialResult: {
          content: [],
          details: { pivanOrigin: firstOrigin, pivanOriginOnly: true },
        },
      });
      rerender(view());
      expect(container.querySelectorAll(".tool-log-link")).toHaveLength(0);
      for (const [id, callOrigin] of [
        ["call", firstOrigin],
        ["call-b", secondOrigin],
      ] as const) {
        if (delivery === "origin-only")
          events.handleToolOutputUpdate({
            sessionId: "rpc",
            toolUseId: id,
            partialResult: {
              content: [],
              details: { pivanOrigin: callOrigin, pivanOriginOnly: true },
            },
          });
        else
          events.handleToolResult({
            sessionId: "rpc",
            toolUseId: id,
            content: "finished",
            isError: false,
            origin: callOrigin,
          });
      }
      rerender(view());
      for (const details of container.querySelectorAll<HTMLDetailsElement>(
        "details.pi-tool-entry",
      )) {
        if (!details.open) fireEvent.click(details.querySelector("summary")!);
      }
      expect(
        [...container.querySelectorAll(".pi-bash-command")].map((node) => node.textContent),
      ).toEqual([`$ ${command}`, `$ ${second}`]);
      const links = [...container.querySelectorAll<HTMLButtonElement>(".tool-log-link")];
      const paths = [
        ...firstPaths,
        "/ws/scratch.noindex/E0005/T1267/captures.log",
        "/ws/scratch.noindex/E0005/T1267/captures.log",
      ];
      expect(links.map((link) => link.title)).toEqual(paths.map((path) => `Open file: ${path}`));
      expect(invoke.mock.calls.filter(([name]) => name !== "pi_rpc_send_raw")).toEqual([]);
      invoke.mockImplementation(async (name: string, args: { request?: { path: string } }) =>
        name === "read_log_tail" ? snapshot("exact call content", args.request!.path) : undefined,
      );
      for (const [i, link] of links.entries()) {
        fireEvent.click(link);
        await act(flush);
        expect(selectActiveTab(result.getState())).toMatchObject({
          kind: "log-preview",
          path: paths[i],
          isReadOnly: true,
          autoRefresh: true,
        });
      }
      expect(result.getState().tabs.order).toHaveLength(new Set(paths).size);
      expect(
        invoke.mock.calls
          .filter(([name]) => name === "read_log_tail")
          .map(([, args]) => args.request.path),
      ).toEqual([...new Set(paths)]);
      const use = result
        .getState()
        .piRpc.sessions.rpc.activityLog.find(
          (entry) => entry.type === "tool-use" && entry.id === "call",
        )!;
      if (use.type !== "tool-use") throw new Error("Expected originating tool use");
      rerender(<ActivityEntry entry={use} isStreaming={false} />);
      expect(container.querySelectorAll(".tool-log-link")).toHaveLength(firstPaths.length);
      const compact = trimAndCompactActivity([
        use,
        ...Array.from({ length: 201 }, (_, ts): PiRpcActivityEntry => ({
          type: "text",
          delta: "later",
          ts,
        })),
      ])[0];
      if (compact.type !== "compact") throw new Error("Expected compaction");
      rerender(<ActivityEntry entry={{ ...compact, hydratedEntry: use }} isStreaming={false} />);
      expect(container.querySelectorAll(".tool-log-link")).toHaveLength(firstPaths.length);
      act(() => {
        result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
      });
      const reads = invoke.mock.calls.length;
      for (const link of container.querySelectorAll<HTMLButtonElement>(".tool-log-link")) {
        expect(link).toBeDisabled();
        fireEvent.click(link);
      }
      expect(invoke.mock.calls).toHaveLength(reads);
    },
  );
  it.each(["Session", "Debug"] as const)(
    "%s keeps explicitly mutated repeated logs inert without restoring origin",
    async (surface) => {
      const result = store();
      const command =
        'PIVAN_TASK_SCRATCH="$UNKNOWN"; some-new-cli > "$PIVAN_TASK_SCRATCH/run.log"; another-new-cli "$PIVAN_TASK_SCRATCH/run.log"';
      const entry: PiRpcActivityEntry = {
        type: "tool-use",
        id: "call",
        name: "bash",
        input: { command },
        origin,
        ts: 1,
      };
      const { container } = renderWithProviders(
        surface === "Session" ? (
          <ActivityFeed activityLog={[entry]} isRunning />
        ) : (
          <ActivityEntry entry={entry} isStreaming={false} />
        ),
        { store: result },
      );
      expect(container.querySelector(".pi-bash-command")?.textContent).toBe(`$ ${command}`);
      expect(container.querySelectorAll(".tool-log-unresolved")).toHaveLength(2);
      expect(container.querySelectorAll(".tool-log-link")).toHaveLength(0);
      await act(flush);
      expect(result.getState().tabs.order).toHaveLength(0);
      expect(invoke).not.toHaveBeenCalled();
    },
  );
  it.each(["Session", "Debug"] as const)(
    "%s keeps rejected references plain with no preview or native read",
    async (surface) => {
      const result = store();
      const command =
        'command > "$PIVAN_TASK_SCRATCH/file.py:26:message.log" | tee "/tmp/file.py:26:8:matched text.log"';
      const content = [
        "/Users/eye1/work/pivan-workspace/scratch.noindex/E0005/T1200/source-worktrees/pivan/tools/pivan-harness/runtime/agent/rh-task-finalize.py:265:",
        "'/Users/eye1/Library/Application Support/com.pivan.app/repositories/pivan'",
        '/tmp/file.py:265:8: "/tmp/file.py":265:',
        "/tmp/parent.dot/pivan /tmp/.env /tmp/name. /tmp/folder/",
        "/tmp/README.md:26:release_note_required: true",
        "/tmp/README.md:38:## No release note required",
        "/tmp/README.md:40:[Omitted long matching line]",
        "/tmp/README.md:42:release_note_required: false",
        "/tmp/README.md:49:release_note_required",
        "/tmp/README.md:54:Note fragments are validated",
        '"/tmp/file.py:26:matched text.log" "/tmp/file.py":26:8:message.log',
      ].join("\n");
      const log: PiRpcActivityEntry[] = [
        { type: "tool-use", id: "call", name: "bash", input: { command }, origin, ts: 1 },
        { type: "tool-result", toolUseId: "call", content, isError: false, origin, ts: 2 },
      ];
      const { container, rerender } = renderWithProviders(
        surface === "Session" ? (
          <ActivityFeed activityLog={log} isRunning={false} />
        ) : (
          <>
            {log.map((entry, i) => (
              <ActivityEntry key={i} entry={entry} isStreaming={false} />
            ))}
          </>
        ),
        { store: result },
      );
      expect(container.querySelector(".pi-bash-command")?.textContent).toBe(`$ ${command}`);
      expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(content);
      expect(container.querySelectorAll(".tool-log-link, .tool-log-unresolved")).toHaveLength(0);
      await act(flush);
      expect(result.getState().tabs.order).toHaveLength(0);
      expect(invoke).not.toHaveBeenCalled();
      const valid = [
        ...log,
        {
          type: "tool-result",
          toolUseId: "valid",
          content: "/tmp/standalone.log",
          isError: false,
          origin,
          ts: 3,
        } as PiRpcActivityEntry,
      ];
      rerender(
        surface === "Session" ? (
          <ActivityFeed activityLog={valid} isRunning={false} />
        ) : (
          <>
            {valid.map((entry, i) => (
              <ActivityEntry key={i} entry={entry} isStreaming={false} />
            ))}
          </>
        ),
      );
      if (surface === "Session") {
        expect(container.querySelector(".tool-log-link")).toBeNull();
        fireEvent.click(container.querySelector("details:last-child summary")!);
      }
      expect(container.querySelectorAll(".tool-log-link")).toHaveLength(1);
      expect(container.querySelectorAll(".tool-log-unresolved")).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: "/tmp/standalone.log" }));
      await act(flush);
      expect(invoke).toHaveBeenCalledWith("read_log_tail", {
        request: { workspace: "/ws", path: "/tmp/standalone.log" },
      });
      expect(selectActiveTab(result.getState())).toMatchObject({
        kind: "log-preview",
        autoRefresh: true,
        isReadOnly: true,
      });
    },
  );
  it("publishes origin-only facts without inventing output rows or replacing real output", () => {
    const result = store(),
      events = router(result);
    events.handleToolUse({
      sessionId: "rpc",
      id: "call",
      name: "bash",
      input: { command: 'command > "$PIVAN_TASK_SCRATCH/log"' },
    });
    const metadata = { content: [], details: { pivanOrigin: origin, pivanOriginOnly: true } };
    events.handleToolOutputUpdate({ sessionId: "rpc", toolUseId: "call", partialResult: metadata });
    expect(result.getState().piRpc.sessions.rpc.activityLog).toHaveLength(1);
    expect(result.getState().piRpc.sessions.rpc.activityLog[0]).toMatchObject({ origin });
    events.handleToolOutputUpdate({
      sessionId: "rpc",
      toolUseId: "call",
      partialResult: { content: [{ type: "text", text: "real output" }] },
    });
    events.handleToolOutputUpdate({ sessionId: "rpc", toolUseId: "call", partialResult: metadata });
    expect(result.getState().piRpc.sessions.rpc.activityLog).toHaveLength(2);
    expect(result.getState().piRpc.sessions.rpc.activityLog[1]).toMatchObject({
      content: "real output",
      origin,
    });
    events.handleToolOutputUpdate({
      sessionId: "rpc",
      toolUseId: "call",
      partialResult: { content: [] },
    });
    expect(result.getState().piRpc.sessions.rpc.activityLog[1]).toMatchObject({
      content: JSON.stringify({ content: [] }, null, 2),
      sessionContent: "real output",
      origin,
    });
  });
  it.each(['test > "$PIVAN_TASK_SCRATCH/log.txt"', 'tail "$PIVAN_TASK_SCRATCH/log.txt.log"'])(
    "ignores foreign-call metadata and leaves underivable paths unlinked: %s",
    (command) => {
      const result = store(),
        events = router(result);
      events.handleToolUse({
        sessionId: "rpc",
        id: "call",
        name: "bash",
        input: { command },
      });
      events.handleToolOutputUpdate({
        sessionId: "rpc",
        toolUseId: "call",
        partialResult: {
          content: [],
          details: { pivanOrigin: { ...origin, toolCallId: "other" } },
        },
      });
      renderWithProviders(
        <ActivityFeed activityLog={result.getState().piRpc.sessions.rpc.activityLog} isRunning />,
        { store: result },
      );
      const label = command.slice(command.indexOf('"'));
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      const unresolved = document.querySelectorAll(".tool-log-unresolved");
      expect([...unresolved].map((node) => node.textContent)).toEqual(
        label.endsWith('.log"') ? [label] : [],
      );
      expect(invoke).not.toHaveBeenCalled();
    },
  );
  it("retains final-result-only origin through real event routing and standalone result rendering", () => {
    const result = store(),
      events = router(result);
    events.handleToolUse({
      sessionId: "rpc",
      id: "call",
      name: "bash",
      input: { command: 'tail "$PIVAN_TASK_SCRATCH/input.log" > "$PIVAN_TASK_SCRATCH/log.txt"' },
    });
    events.handleToolResult({
      sessionId: "rpc",
      toolUseId: "call",
      content: 'Saved to "$PIVAN_TASK_SCRATCH/final.log"',
      isError: false,
      origin,
    });
    const log = result.getState().piRpc.sessions.rpc.activityLog;
    const input = log.find((entry) => entry.type === "tool-use");
    const output = log.find((entry) => entry.type === "tool-result")!;
    expect(input).toMatchObject({ origin });
    expect(output).toMatchObject({ origin });
    renderWithProviders(
      <>
        <ActivityEntry entry={input!} isStreaming={false} />
        <ActivityEntry entry={output} isStreaming={false} />
      </>,
      { store: result },
    );
    expect(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/input.log"' })).toBeTruthy();
    expect(screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/final.log"' })).toBeTruthy();
    expect(invoke.mock.calls.every(([command]) => command === "pi_rpc_send_raw")).toBe(true);
  });
  it.each(["test >", "tail"])(
    "keeps partial streaming %s input plain until the operand is complete",
    (prefix) => {
      const result = store();
      const { rerender, container } = renderWithProviders(
        <StreamingToolCallCard
          name="bash"
          partialArgs={JSON.stringify({ command: `${prefix} /tmp/partial.log` })}
        />,
        { store: result },
      );
      expect(screen.queryByRole("button", { name: "/tmp/partial.log" })).toBeNull();
      rerender(
        <StreamingToolCallCard
          name="bash"
          partialArgs={JSON.stringify({ command: `${prefix} /tmp/complete.log ` })}
        />,
      );
      expect(screen.getByRole("button", { name: "/tmp/complete.log" })).toBeTruthy();
      expect(container.querySelector(".pi-bash-command")?.textContent).toBe(
        `$ ${prefix} /tmp/complete.log `,
      );
      expect(invoke).not.toHaveBeenCalled();
    },
  );
  it("disables a foreign-workspace reference with a visible reason without retargeting it", () => {
    const result = store();
    renderWithProviders(
      <ActivityEntry
        entry={{
          type: "tool-use",
          id: "call",
          name: "bash",
          input: { command: 'command > "$PIVAN_TASK_SCRATCH/log.txt"' },
          origin,
          ts: 1,
        }}
        isStreaming={false}
      />,
      { store: result },
    );
    const link = screen.getByRole("button", { name: '"$PIVAN_TASK_SCRATCH/log.txt"' });
    expect(link).not.toBeDisabled();
    act(() => {
      result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    });
    expect(link).toBeDisabled();
    expect(link.getAttribute("title")).toBe("Origin workspace is no longer selected");
    fireEvent.click(link);
    expect(invoke).not.toHaveBeenCalled();
    expect(result.getState().tabs.order).toHaveLength(0);
  });
  it.each(['test > "$PIVAN_TASK_SCRATCH/log.txt"', 'tail "$PIVAN_TASK_SCRATCH/input.log"'])(
    "retains exact-call facts through compaction and hydrated rendering: %s",
    (command) => {
      const use: PiRpcActivityEntry = {
        type: "tool-use",
        id: "call",
        name: "bash",
        input: { command },
        origin,
        ts: 1,
      };
      const compact = trimAndCompactActivity([
        use,
        ...Array.from({ length: 201 }, (_, ts): PiRpcActivityEntry => ({
          type: "text",
          delta: "later",
          ts,
        })),
      ])[0];
      expect(compact).toMatchObject({ type: "compact", origin });
      if (compact.type !== "compact") throw new Error("Expected compaction");
      renderWithProviders(
        <ActivityEntry entry={{ ...compact, hydratedEntry: use }} isStreaming={false} />,
        { store: store() },
      );
      expect(
        screen.getByRole("button", { name: command.slice(command.indexOf('"')) }),
      ).toBeTruthy();
      expect(invoke).not.toHaveBeenCalled();
    },
  );
});

describe("log preview toolbar", () => {
  it("uses an icon Refresh and controlled labeled checkbox with one action per activation", () => {
    const result = store();
    result.dispatch(
      logPreviewOpened({ workspace: "/ws", lifetime: "toolbar", snapshot: snapshot() }),
    );
    function ToolbarHost() {
      const tab = useAppSelector(selectActiveTab);
      return tab?.kind === "log-preview" ? <LogPreviewToolbar tab={tab} /> : null;
    }
    const dispatch = vi.spyOn(result, "dispatch");
    renderWithProviders(<ToolbarHost />, { store: result });
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh).toHaveAttribute("title", "Refresh log");
    expect(refresh.textContent).toBe("↺");
    expect(refresh.querySelector('[aria-hidden="true"]')).toHaveTextContent("↺");
    fireEvent.click(refresh);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(selectActiveTab(result.getState())).toMatchObject({ refreshRequest: 1 });

    const checkbox = screen.getByRole("checkbox", { name: "Auto-refresh" });
    expect(checkbox).toBeChecked();
    fireEvent.click(screen.getByText("Auto-refresh"));
    expect(checkbox).not.toBeChecked();
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenLastCalledWith(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
    );
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(dispatch).toHaveBeenCalledTimes(3);
    expect(dispatch).toHaveBeenLastCalledWith(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: true }),
    );
    act(() =>
      result.dispatch(
        logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: true }),
      ),
    );
    expect(checkbox).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBe(checkbox);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("read-only preview lifecycle", () => {
  it("does not admit log IO until native visibility resolves and drops disposed readbacks", async () => {
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    const pending: ((visible: boolean) => void)[] = [];
    windowDisplayed.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const rendered = renderWithProviders(<PreviewHost />, { store: result });
    await act(flush);
    expect(pending).toHaveLength(1);
    expect(invoke).toHaveBeenCalledTimes(1);
    const id = result.getState().tabs.activeTabId!;
    act(() => result.dispatch(userTabActivated(null)));
    act(() => result.dispatch(userTabActivated(id)));
    await act(async () => {
      pending[0](true);
      await flush();
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(2);
    await act(async () => {
      pending[1](false);
      await flush();
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    rendered.unmount();
  });
  it("recovers from a native-only rapid hide/show even when WebKit coalesces the event", async () => {
    vi.useFakeTimers();
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    windowDisplayed.mockResolvedValue(false);
    renderWithProviders(<PreviewHost />, { store: result });
    await act(flush);
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(invoke).toHaveBeenCalledTimes(1);
    windowDisplayed.mockResolvedValue(true);
    invoke.mockResolvedValue(snapshot("native-only restore"));
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe(
      "native-only restore",
    );
    expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBeChecked();
  });
  it("ignores a late visibility callback after unsubscribe", async () => {
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    const subscribe = vi.spyOn(document, "addEventListener");
    const rendered = renderWithProviders(<PreviewHost />, { store: result });
    await act(flush);
    const listener = subscribe.mock.calls.find(
      ([name]) => name === "visibilitychange",
    )?.[1] as EventListener;
    expect(listener).toBeTypeOf("function");
    rendered.unmount();
    const calls = windowDisplayed.mock.calls.length;
    listener(new Event("visibilitychange"));
    await act(flush);
    expect(windowDisplayed).toHaveBeenCalledTimes(calls);
    expect(invoke).toHaveBeenCalledTimes(2);
    subscribe.mockRestore();
  });
  it("drops automatic reads across workspace away/back and new lifetimes", async () => {
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    const pending: ((value: LogTailSnapshot) => void)[] = [];
    invoke.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    renderWithProviders(<PreviewHost />, { store: result });
    await act(flush);
    act(() => result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" }))));
    act(() => result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" }))));
    await act(async () => {
      pending[0](snapshot("old owner"));
      await flush();
    });
    expect(pending).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("first\nlast");
    const id = result.getState().tabs.activeTabId!;
    act(() => {
      result.dispatch(userTabClosed(id));
      result.dispatch(
        logPreviewOpened({
          workspace: "/ws",
          lifetime: "reopened",
          snapshot: snapshot("new lifetime"),
        }),
      );
    });
    await act(flush);
    expect(pending).toHaveLength(3);
    await act(async () => {
      pending[1](snapshot("old lifetime"));
      pending[2](snapshot("current"));
      await flush();
    });
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("current");
    expect(selectActiveTab(result.getState())).toMatchObject({
      lifetime: "reopened",
      autoRefresh: true,
    });
  });
  it("fails closed when native visibility cannot be read", async () => {
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    const warn = vi.spyOn(console, "warn");
    windowDisplayed.mockRejectedValue(new Error("visibility unavailable"));
    try {
      renderWithProviders(<PreviewHost />, { store: result });
      await act(flush);
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        "Unable to determine log viewer window visibility",
        expect.any(Error),
      );
    } finally {
      warn.mockRestore();
    }
  });
  it("blocks native-hidden admission before WebKit catches up and suppresses hidden publication", async () => {
    vi.useFakeTimers();
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    windowDisplayed.mockResolvedValue(false);
    const rendered = renderWithProviders(<PreviewHost />, { store: result });
    await act(flush);
    expect(invoke).toHaveBeenCalledTimes(1);
    rendered.unmount();
    windowDisplayed.mockResolvedValueOnce(true).mockResolvedValue(false);
    invoke.mockResolvedValue(snapshot("must not publish"));
    renderWithProviders(<PreviewHost />, { store: result });
    await act(flush);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("first\nlast");
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(invoke).toHaveBeenCalledTimes(2);
  });
  it("serializes rapid hide/show around delayed reads without stale publication or queued hidden IO", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    const pending: ((value: LogTailSnapshot) => void)[] = [];
    invoke.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const rendered = renderWithProviders(<PreviewHost />, { store: result });
    const change = (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state);
      fireEvent(document, new Event("visibilitychange"));
    };
    try {
      await act(flush);
      expect(pending).toHaveLength(1);
      change("hidden");
      change("visible");
      change("hidden");
      await act(async () => {
        pending[0](snapshot("stale"));
        await flush();
      });
      expect(pending).toHaveLength(1);
      expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("first\nlast");
      change("visible");
      await act(flush);
      expect(pending).toHaveLength(2);
      await act(async () => {
        pending[1](snapshot("resumed"));
        await flush();
      });
      expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("resumed");
      change("hidden");
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(pending).toHaveLength(2);
      fireEvent.click(screen.getByRole("checkbox", { name: "Auto-refresh" }));
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await act(flush);
      change("visible");
      await act(flush);
      expect(pending).toHaveLength(2);
      expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).not.toBeChecked();
    } finally {
      rendered.unmount();
      visibility.mockRestore();
    }
  });
  it("suspends on document hide, resumes once and ignores focus-only changes", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    const rendered = renderWithProviders(<PreviewHost />, { store: result });
    try {
      await act(flush);
      expect(invoke).toHaveBeenCalledTimes(2);
      fireEvent.blur(window);
      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(invoke).toHaveBeenCalledTimes(3);
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(invoke).toHaveBeenCalledTimes(3);
      expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBeChecked();
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      await act(flush);
      expect(invoke).toHaveBeenCalledTimes(4);
      fireEvent(document, new Event("visibilitychange"));
      fireEvent.focus(window);
      await act(flush);
      expect(invoke).toHaveBeenCalledTimes(4);
    } finally {
      rendered.unmount();
      visibility.mockRestore();
    }
  });
  it("keeps owner/path identity unambiguous when paths contain separator punctuation", () => {
    const result = store();
    result.dispatch(
      logPreviewOpened({ workspace: "/ws:/x", lifetime: "a", snapshot: snapshot("a", "/y") }),
    );
    result.dispatch(
      logPreviewOpened({ workspace: "/ws", lifetime: "b", snapshot: snapshot("b", "/x:/y") }),
    );
    expect(result.getState().tabs.order).toHaveLength(2);
    expect(selectActiveTab(result.getState())).toMatchObject({
      workspace: "/ws",
      snapshot: { text: "b" },
    });
  });
  it("disposes browser timers with a valid Window receiver on Off, hide and close", async () => {
    vi.useFakeTimers();
    const nativeCancel = window.clearTimeout;
    const cancel = vi.spyOn(window, "clearTimeout").mockImplementation(function (
      this: unknown,
      timer,
    ) {
      if (this !== undefined && this !== window)
        throw new TypeError("Can only call Window.clearTimeout on instances of Window");
      nativeCancel(timer);
    });
    try {
      const result = store();
      await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
      const rendered = renderWithProviders(<PreviewHost />, { store: result });
      const checkbox = screen.getByRole("checkbox", { name: "Auto-refresh" });
      expect(checkbox).toBeChecked();
      await act(flush);
      fireEvent.click(checkbox);
      expect(checkbox).not.toBeChecked();
      expect(cancel).toHaveBeenCalledTimes(1);
      fireEvent.click(checkbox);
      await act(flush);
      const id = result.getState().tabs.activeTabId!;
      await act(async () => result.dispatch(userTabActivated(null)));
      expect(cancel).toHaveBeenCalledTimes(2);
      await act(async () => {
        result.dispatch(userTabActivated(id));
        await flush();
      });
      await act(async () => result.dispatch(userTabClosed(id)));
      expect(cancel).toHaveBeenCalledTimes(3);
      rendered.unmount();
    } finally {
      cancel.mockRestore();
    }
  });
  it("opens On, preserves explicit Off, refreshes once, serializes On and cancels Off/hidden/closed reads", async () => {
    vi.useFakeTimers();
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    renderWithProviders(<PreviewHost />, { store: result });
    const checkbox = screen.getByRole("checkbox", { name: "Auto-refresh" });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockResolvedValue(snapshot("explicit"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(flush);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("explicit");
    let finish!: (value: LogTailSnapshot) => void;
    invoke.mockImplementation(
      () =>
        new Promise<LogTailSnapshot>((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    await act(flush);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(invoke).toHaveBeenCalledTimes(3);
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    await act(async () => {
      finish(snapshot("stale"));
      await flush();
    });
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("explicit");
    invoke.mockResolvedValue(snapshot("live"));
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    await act(flush);
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("live");
    const id = result.getState().tabs.activeTabId!;
    await act(async () => {
      result.dispatch(userTabActivated(null));
      await vi.advanceTimersByTimeAsync(5000);
    });
    const hiddenReads = invoke.mock.calls.length;
    await act(async () => {
      result.dispatch(userTabActivated(id));
      await flush();
    });
    expect(invoke).toHaveBeenCalledTimes(hiddenReads + 1);
    expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBeChecked();
    await act(async () => {
      result.dispatch(userTabClosed(id));
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(invoke).toHaveBeenCalledTimes(hiddenReads + 1);
    await act(async () => {
      await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    });
    expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBeChecked();
  });
  it("rejects old lifetimes, hidden tabs, older explicit generations and owner-switch responses", async () => {
    const result = store();
    result.dispatch(logPreviewOpened({ workspace: "/ws", lifetime: "one", snapshot: snapshot() }));
    const id = result.getState().tabs.activeTabId!;
    result.dispatch(logAutoRefreshChanged({ tabId: id, enabled: true }));
    result.dispatch(userTabClosed(id));
    result.dispatch(
      logPreviewOpened({ workspace: "/ws", lifetime: "two", snapshot: snapshot("new") }),
    );
    result.dispatch(
      logSnapshotReceived({
        tabId: id,
        lifetime: "one",
        request: 0,
        automatic: false,
        snapshot: snapshot("stale"),
      }),
    );
    expect(selectActiveTab(result.getState())).toMatchObject({
      snapshot: { text: "new" },
      autoRefresh: true,
    });
    let finish!: (value: LogTailSnapshot) => void;
    invoke.mockImplementation(
      () =>
        new Promise<LogTailSnapshot>((resolve) => {
          finish = resolve;
        }),
    );
    const open = result.dispatch(userOpenLogPreview({ workspace: "/ws", path: "/tmp/other" }));
    await flush();
    result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    finish(snapshot("stale", "/tmp/other"));
    await open;
    expect(result.getState().tabs.order).toHaveLength(1);
  });
  it("serializes explicit generations and never publishes the superseded result", async () => {
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    result.dispatch(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
    );
    renderWithProviders(<PreviewHost />, { store: result });
    const pending: ((value: LogTailSnapshot) => void)[] = [];
    invoke.mockImplementation(
      () => new Promise<LogTailSnapshot>((resolve) => pending.push(resolve)),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(flush);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(flush);
    expect(pending).toHaveLength(1);
    await act(async () => {
      pending[0](snapshot("superseded"));
      await flush();
    });
    expect(pending).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("first\nlast");
    await act(async () => {
      pending[1](snapshot("latest"));
      await flush();
    });
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("latest");
  });
  it.each(["hidden", "owner"] as const)(
    "cancels an explicit read on %s change without silently refreshing a paused return",
    async (change) => {
      const result = store();
      await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
      result.dispatch(
        logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
      );
      renderWithProviders(<PreviewHost />, { store: result });
      const id = result.getState().tabs.activeTabId!;
      let finish!: (value: LogTailSnapshot) => void;
      invoke.mockImplementation(
        () =>
          new Promise<LogTailSnapshot>((resolve) => {
            finish = resolve;
          }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await act(flush);
      act(() => {
        if (change === "hidden") result.dispatch(userTabActivated(null));
        else result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
      });
      await act(async () => {
        finish(snapshot("cancelled"));
        await flush();
      });
      act(() => {
        if (change === "hidden") result.dispatch(userTabActivated(id));
        else result.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
      });
      await act(flush);
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("first\nlast");
      expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).not.toBeChecked();
    },
  );
  it("preserves Follow and measured byte anchors without horizontal position across append, hide, eviction, truncation and recreation", async () => {
    const result = store();
    const lines = (from: number, to: number) =>
      Array.from(
        { length: to - from },
        (_, i) => `line ${String(i + from).padStart(2, "0")}\n`,
      ).join("");
    invoke.mockResolvedValue(snapshot(lines(0, 30)));
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    renderWithProviders(<PreviewHost />, { store: result });
    let viewport = screen.getByRole("region", { name: "Log text" });
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (!this.hasAttribute("data-log-offset")) return { top: 0, height: 0 } as DOMRect;
        const index = Array.from(this.parentElement?.children ?? []).indexOf(this);
        const top =
          (index === 0 ? 0 : 100 + index * 20) -
          (this.closest(".log-preview-viewport")?.scrollTop ?? 0);
        return { top, height: index === 0 ? 120 : 20 } as DOMRect;
      });
    const geometry = () =>
      Object.defineProperties(viewport, {
        clientHeight: { configurable: true, value: 100 },
        scrollHeight: {
          configurable: true,
          get: () => 100 + viewport.querySelectorAll("[data-log-offset]").length * 20,
        },
      });
    geometry();
    const refresh = async (next: LogTailSnapshot) => {
      invoke.mockResolvedValue(next);
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await act(flush);
    };
    await refresh(snapshot(lines(0, 35)));
    expect(viewport.scrollTop).toBe(viewport.scrollHeight);
    fireEvent.scroll(viewport, { target: { scrollTop: 200, scrollLeft: 27 } });
    await refresh(snapshot(lines(0, 40)));
    expect(viewport.scrollTop).toBe(200);
    expect(viewport.scrollLeft).toBe(0);
    const id = result.getState().tabs.activeTabId!;
    act(() => {
      result.dispatch(userTabActivated(null));
    });
    expect(result.getState().tabs.byId[id]).toMatchObject({
      view: { follow: false, anchorOffset: 40, scrollLeft: 0 },
    });
    act(() => {
      result.dispatch(userTabActivated(id));
    });
    viewport = screen.getByRole("region", { name: "Log text" });
    geometry();
    await refresh(snapshot(lines(0, 40)));
    expect(viewport.scrollTop).toBe(200);
    expect(viewport.scrollLeft).toBe(0);
    await refresh({ ...snapshot(lines(20, 50)), start: 160, size: 400, omittedPrefix: true });
    expect(viewport.scrollTop).toBe(0);
    expect(screen.getByText(/Follow remains Off/)).toBeTruthy();
    await refresh(snapshot("short\n"));
    expect(viewport.scrollTop).toBe(0);
    await refresh({ ...snapshot(lines(0, 40)), version: "device:replacement" });
    expect(viewport.scrollTop).toBe(0);
    expect(screen.getByText(/Follow remains Off/)).toBeTruthy();
    fireEvent.scroll(viewport, {
      target: { scrollTop: viewport.scrollHeight - viewport.clientHeight },
    });
    expect(screen.queryByText(/Follow remains Off/)).toBeNull();
    await refresh({ ...snapshot(lines(0, 45)), version: "device:replacement" });
    expect(viewport.scrollTop).toBe(viewport.scrollHeight);
    rect.mockRestore();
  });
  it("retains a UTF-8 logical line inside wrapped rows across refresh, reflow, clamping and observer disposal", async () => {
    const result = store();
    const text = "é\t  \n" + "/unbroken-path".repeat(20) + "\n\n  tail\n";
    let heights = [60, 100, 20, 20];
    let width = 300;
    const height = 40;
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (!this.hasAttribute("data-log-offset")) return { top: 0, height: 0 } as DOMRect;
        const index = Array.from(this.parentElement!.children).indexOf(this);
        const viewport = this.closest(".log-preview-viewport")!;
        return {
          top: heights.slice(0, index).reduce((a, b) => a + b, 0) - viewport.scrollTop,
          height: heights[index],
        } as DOMRect;
      });
    const dimensions = [
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width),
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height),
      vi
        .spyOn(HTMLElement.prototype, "scrollHeight", "get")
        .mockImplementation(() => heights.reduce((a, b) => a + b, 0)),
    ];
    invoke.mockResolvedValue(snapshot(text));
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    result.dispatch(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
    );
    const rendered = renderWithProviders(<PreviewHost />, { store: result });
    const viewport = screen.getByRole("region", { name: "Log text" });
    expect(viewport.textContent).toBe(text);
    fireEvent.scroll(viewport, { target: { scrollTop: 95 } });
    heights = [120, 140, 20, 20];
    width = 150;
    fireEvent.scroll(viewport, { target: { scrollTop: 260 } });
    expect(viewport.scrollTop).toBe(155);
    act(() => resizeObservers.at(-1)!.notify());
    expect(viewport.scrollTop).toBe(155);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(flush);
    expect(viewport.scrollTop).toBe(155);
    const id = result.getState().tabs.activeTabId!;
    act(() => result.dispatch(userTabActivated(null)));
    expect(result.getState().tabs.byId[id]).toMatchObject({
      view: {
        follow: false,
        anchorOffset: new TextEncoder().encode("é\t  \n").length,
        withinLine: 35,
        scrollLeft: 0,
      },
    });
    const disposed = resizeObservers.at(-1)!;
    expect(disposed.disconnect).toHaveBeenCalledOnce();
    act(() => disposed.notify());
    act(() => result.dispatch(userTabActivated(id)));
    const revisited = screen.getByRole("region", { name: "Log text" });
    expect(revisited.scrollTop).toBe(155);
    heights = [20, 20, 20, 20];
    width = 800;
    act(() => resizeObservers.at(-1)!.notify());
    expect(revisited.scrollTop).toBe(39);
    act(() => result.dispatch(userTabActivated(null)));
    expect(result.getState().tabs.byId[id]).toMatchObject({
      view: { follow: false, withinLine: 19 },
    });
    act(() => result.dispatch(userTabActivated(id)));
    const restored = screen.getByRole("region", { name: "Log text" });
    fireEvent.scroll(restored, { target: { scrollTop: 40 } });
    heights = [100, 100, 20, 20];
    width = 200;
    act(() => resizeObservers.at(-1)!.notify());
    expect(restored.scrollTop).toBe(restored.scrollHeight);
    rendered.unmount();
    expect(result.getState().tabs.byId[id]).toMatchObject({ view: { follow: true } });
    rect.mockRestore();
    dimensions.forEach((mock) => mock.mockRestore());
  });
  it("rejects a changed canonical target rather than displaying retargeted content", async () => {
    const result = store();
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    renderWithProviders(<PreviewHost />, { store: result });
    invoke.mockResolvedValue(snapshot("retargeted content", "/tmp/other-target"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(flush);
    expect(screen.getByText(/Canonical target changed/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("");
  });
  it.each(["", "\n\n", " \t  \n\n é🙂\n", "x".repeat(65530)])(
    "preserves bounded log source text and UTF-8 line starts (case %#)",
    async (text) => {
      const result = store();
      invoke.mockResolvedValue(snapshot(text));
      await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
      result.dispatch(
        logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
      );
      renderWithProviders(<PreviewHost />, { store: result });
      const region = screen.getByRole("region", { name: "Log text" });
      expect(region.textContent).toBe(text);
      let offset = 0;
      for (const line of region.querySelectorAll<HTMLElement>("[data-log-offset]")) {
        expect(Number(line.dataset.logOffset)).toBe(offset);
        offset += new TextEncoder().encode(line.textContent!).length;
      }
      expect(offset).toBe(new TextEncoder().encode(text).length);
    },
  );
  it("bounds display lines, retains no editor buffer, and shows errors without external fallback", async () => {
    const result = store();
    invoke.mockResolvedValue(
      snapshot(Array.from({ length: 1500 }, (_, i) => `line ${i}\n`).join("")),
    );
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    renderWithProviders(<PreviewHost />, { store: result });
    const text = screen.getByRole("region", { name: "Log text" }).textContent!;
    expect(text.startsWith("line 500\n")).toBe(true);
    expect(text.endsWith("line 1499\n")).toBe(true);
    expect(screen.getByText(/earlier bytes\/lines omitted/)).toBeTruthy();
    invoke.mockRejectedValue(new Error("permission denied"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(flush);
    expect(screen.getByText(/permission denied/)).toBeTruthy();
    expect(invoke.mock.calls.every(([command]) => command === "read_log_tail")).toBe(true);
  });
});
