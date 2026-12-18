import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "./test-utils";
import { origin, router } from "./factories/toolLogEvents";
import { previewStore, snapshot } from "./factories/toolLogPreview";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import { openFile } from "../features/editor/commands";
import { LogPreview } from "../features/editor/ui/LogPreview";
import { useAppSelector } from "../store/hooks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories/workspace";

const io = vi.hoisted(() => ({ readLogTail: vi.fn(), readWorkspaceFile: vi.fn() }));
vi.mock("../services/workspace", async (load) => ({
  ...(await load<typeof import("../services/workspace")>()),
  ...io,
}));
vi.mock("../services/window", () => ({ isWindowDisplayed: async () => false }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  invoke.mockReset().mockResolvedValue(undefined);
  io.readWorkspaceFile.mockReset().mockResolvedValue("normal text");
  io.readLogTail
    .mockReset()
    .mockImplementation(async (_workspace, path) => snapshot("read-only tail", path));
});

afterEach(() => vi.unstubAllGlobals());

function Preview() {
  const tab = useAppSelector(selectActiveTab);
  return tab?.kind === "log-preview" && <LogPreview key={tab.lifetime} tab={tab} />;
}

it("runs Session tool links through the normal editor and read-only log routes only on click", async () => {
  const store = previewStore(),
    events = router(store);
  const input = '"$PIVAN_TASK_SCRATCH/wait.progress.json"';
  const inputPath = `${origin.values.PIVAN_TASK_SCRATCH}/wait.progress.json`;
  const logInput = '"$PIVAN_TASK_SCRATCH/ci-wait.progress"';
  const logPath = `${origin.values.PIVAN_TASK_SCRATCH}/ci-wait.progress`;
  const command = `pivan-harness task-ci-wait > ${input} 2> ${logInput}`;
  const view = (isRunning: boolean) => (
    <>
      <ActivityFeed
        activityLog={store.getState().piRpc.sessions.rpc.activityLog}
        isRunning={isRunning}
      />
      <Preview />
    </>
  );
  events.handleToolUse({ sessionId: "rpc", id: "call", name: "bash", input: { command } });
  const { container, rerender } = renderWithProviders(view(true), { store });
  expect(screen.queryByRole("button", { name: input })).toBeNull();
  events.handleToolOutputUpdate({
    sessionId: "rpc",
    toolUseId: "call",
    partialResult: {
      content: [],
      details: { pivanOrigin: origin, pivanOriginOnly: true },
    },
  });
  rerender(view(true));
  expect(screen.getByRole("button", { name: input })).toHaveAttribute(
    "title",
    `Open file: ${inputPath}`,
  );
  expect(screen.getByRole("button", { name: logInput })).toHaveAttribute(
    "title",
    `Open file: ${logPath}`,
  );
  expect(container.querySelector(".pi-bash-command")?.textContent).toBe(`$ ${command}`);
  events.handleToolOutputUpdate({
    sessionId: "rpc",
    toolUseId: "call",
    partialResult: {
      content: [{ type: "text", text: `Full output: ${logPath}\n` }],
      details: { pivanOrigin: origin },
    },
  });
  rerender(view(true));
  expect(screen.getByRole("button", { name: logPath })).toBeEnabled();
  expect(store.getState().tabs.order).toEqual([]);
  expect(io.readWorkspaceFile).not.toHaveBeenCalled();
  expect(io.readLogTail).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: input }));
  await waitFor(() =>
    expect(selectActiveTab(store.getState())).toMatchObject({
      kind: "project-file",
      isReadOnly: false,
      isDirty: false,
      content: "normal text",
    }),
  );
  const documentId = store.getState().tabs.activeTabId;
  expect(io.readWorkspaceFile).toHaveBeenCalledExactlyOnceWith(inputPath);
  expect(io.readLogTail).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: logInput }));
  expect(await screen.findByRole("region", { name: "Log text" })).toHaveTextContent(
    "read-only tail",
  );
  expect(io.readLogTail).toHaveBeenCalledExactlyOnceWith("/ws", logPath);
  expect(selectActiveTab(store.getState())).toMatchObject({
    path: logPath,
    kind: "log-preview",
    autoRefresh: true,
    isReadOnly: true,
    content: "",
    savedContent: "",
    isDirty: false,
  });
  act(() =>
    events.handleToolResult({
      sessionId: "rpc",
      toolUseId: "call",
      content: `Full output: ${logPath}`,
      isError: false,
    }),
  );
  rerender(view(false));
  expect(screen.getByRole("button", { name: input })).toBeEnabled();
  expect(screen.getByRole("button", { name: logPath })).toBeEnabled();
  await act(() => store.dispatch(openFile({ path: inputPath, source: "project" })).unwrap());
  expect(store.getState().tabs.order).toHaveLength(2);
  expect(store.getState().tabs.activeTabId).toBe(documentId);
  expect(io.readWorkspaceFile).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("pi_rpc_send_raw", {
    sessionId: "rpc",
    json: expect.stringMatching(/^\{"type":"get_session_stats","id":"context-usage-\d+"\}$/),
  });
});

it("renders final-only origin in a standalone result, with collapsed Session disclosure and a Debug link", async () => {
  const store = previewStore(),
    events = router(store);
  const output = '"$PIVAN_TASK_SCRATCH/checked-merge.stderr"';
  const path = `${origin.values.PIVAN_TASK_SCRATCH}/checked-merge.stderr`;
  events.handleToolResult({
    sessionId: "rpc",
    toolUseId: "call",
    content: `Saved to ${output}`,
    isError: false,
    origin,
  });
  const log = store.getState().piRpc.sessions.rpc.activityLog;
  const result = log.find((entry) => entry.type === "tool-result")!;
  const { container, rerender } = renderWithProviders(
    <ActivityFeed activityLog={log} isRunning={false} />,
    { store },
  );
  expect(screen.queryByRole("button", { name: output })).toBeNull();
  fireEvent.click(container.querySelector("details summary")!);
  expect(screen.getByRole("button", { name: output })).toHaveAttribute(
    "title",
    `Open file: ${path}`,
  );
  rerender(
    <>
      <ActivityEntry entry={result} isStreaming={false} />
      <Preview />
    </>,
  );
  const link = screen.getByRole("button", { name: output });
  expect(io.readLogTail).not.toHaveBeenCalled();
  fireEvent.click(link);
  expect(await screen.findByRole("region", { name: "Log text" })).toHaveTextContent(
    "read-only tail",
  );
  expect(io.readLogTail).toHaveBeenCalledExactlyOnceWith("/ws", path);
  act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" }))));
  expect(link).toBeDisabled();
  expect(link).toHaveAttribute("title", "Origin workspace is no longer selected");
  fireEvent.click(link);
  expect(io.readLogTail).toHaveBeenCalledTimes(1);
  expect(store.getState().tabs.order).toHaveLength(1);
});
