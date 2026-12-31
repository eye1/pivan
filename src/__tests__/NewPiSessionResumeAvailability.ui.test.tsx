import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { makeEpicSummary, makeWorkspaceSummary, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { PiSessionShellProvider } from "../surfaces/PiSessionPanel";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionDisconnected,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import type { PiResumeSessionSummary } from "../types/piRpc";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  start: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../services/devBridgeEvents", () => ({ onDevBridgeCommand: vi.fn(async () => () => {}) }));
vi.mock("../features/session-launch/ui/PiSessionShellPresentation", () => ({
  PiSessionHarnessStack: () => null,
}));

const workspace = makeWorkspaceSummary({
  root: "/fixture",
  epics: [makeEpicSummary({ id: "E0001", slug: "fixture", path: "/fixture/epics/E0001-fixture" })],
});
function makeStore() {
  return createTestStore({
    workspace: { ...workspaceSlice.getInitialState(), summary: workspace },
  });
}
const histories: PiResumeSessionSummary[] = [
  { id: "one", path: "/sessions/one.jsonl", label: "Same name", timestamp: "" },
  { id: "two", path: "/sessions/two.jsonl", label: "Same name", timestamp: "" },
];

function Harness() {
  const shell = usePiSessionShell();
  return (
    <>
      <NewPiSessionModeDialog
        workspace={workspace}
        openTabs={shell.tabs}
        onStart={mocks.start}
        onCancel={() => {}}
      />
      {shell.tabs.map((tab) => (
        <button key={tab.sessionId} onClick={() => void shell.closePiSession(tab.sessionId)}>
          Close {tab.sessionId}
        </button>
      ))}
      <button onClick={() => shell.openPiSession({ resumeSession: histories[0] })}>
        Pending resume
      </button>
    </>
  );
}

function openHistory(store: ReturnType<typeof createTestStore>, sid: string, path?: string) {
  store.dispatch(sessionConnecting(sid));
  if (path) store.dispatch(sessionPathUpdated({ sessionId: sid, sessionPath: path }));
  store.dispatch(
    piRpcSessionRegistered({
      cockpitSessionId: sid === "first" ? 1 : 2,
      rpcSessionId: sid,
      label: "Unrelated label",
    }),
  );
}

async function setup(store = makeStore()) {
  renderWithProviders(
    <PiSessionShellProvider>
      <Harness />
    </PiSessionShellProvider>,
    { store },
  );
  fireEvent.click(screen.getByLabelText(/Resume existing session/));
  await screen.findByRole("radiogroup", { name: "Recent AI sessions" });
  return {
    store,
    rows: () => screen.getAllByRole<HTMLInputElement>("radio", { name: /Same name/ }),
    start: screen.getByRole("button", { name: "Start resume existing session" }),
  };
}

beforeEach(() => {
  localStorage.clear();
  mocks.start.mockReset();
  mocks.invoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "pi_rpc_list_sessions_snapshot") return { sessions: histories };
    if (command === "pi_rpc_resolve_session_path") return args?.sessionPath;
    if (command === "pi_rpc_get_available_models_snapshot") return { models: [] };
    if (command === "pi_rpc_get_settings_snapshot") return { settings: {} };
    if (command === "read_epic_task_templates") return { templates: [], diagnostics: [] };
    return null;
  });
});
afterEach(cleanup);

describe("New AI Session Resume open-file availability", () => {
  it("renders bounded 100-row pages with accessible Load more, Previous and exact older-file selection", async () => {
    const pages = [0, 1].map((page) =>
      Array.from({ length: 100 }, (_, index) => ({
        id: `${page}-${index}`,
        path: `/sessions/${page}-${index}.jsonl`,
        label: `Page ${page} item ${index}`,
        timestamp: "",
      })),
    );
    const fallback = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (command, args) => {
      if (command !== "pi_rpc_list_sessions_snapshot") return fallback(command, args);
      const request = args?.picker as { cursor?: string; cancel?: boolean } | undefined;
      if (request?.cancel) return { sessions: [] };
      return request?.cursor
        ? { sessions: pages[1], offset: 100, nextCursor: null }
        : { sessions: pages[0], offset: 0, nextCursor: "view:100" };
    });
    await setup();
    const group = () => screen.getByRole("radiogroup", { name: "Recent AI sessions" });
    expect(within(group()).getAllByRole("radio")).toHaveLength(100);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("101–200 · End of results");
    expect(within(group()).getAllByRole("radio")).toHaveLength(100);
    expect(screen.queryByText("Page 0 item 0")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    await screen.findByText("1–100 · More available");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("101–200 · End of results");
    fireEvent.click(within(group()).getByRole("radio", { name: /Page 1 item 0/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start resume existing session" }));
    await waitFor(() =>
      expect(mocks.start).toHaveBeenCalledWith(
        expect.objectContaining({ resumeSession: pages[1][0] }),
      ),
    );
    expect(mocks.invoke).toHaveBeenCalledWith("pi_rpc_resolve_session_path", {
      sessionPath: pages[1][0].path,
    });
  });
  it("refuses an exact history deleted before Start without picking a substitute", async () => {
    const { rows, start } = await setup();
    const normal = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) =>
      command === "pi_rpc_resolve_session_path" ? Promise.resolve(null) : normal(command, args),
    );
    fireEvent.click(rows()[0]);
    fireEvent.click(start);
    expect(await screen.findByText(/selected session file is no longer available/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it.each([
    "  01A11A5B-26F9-75A4-B119-486B42EA7233  ",
    "  WORKFLOW-20261007-133225-T1239-A2C7728D  ",
    "work",
    "wrkfloww",
    "MiXeD-Case",
    "/tmp/work-flow_01.jsonl",
  ])("preserves literal input %j without selecting a match", async (value) => {
    const { rows, start } = await setup();
    const search = screen.getByLabelText("Search all local sessions");
    expect(search).toHaveAttribute("placeholder", "Label, path, session ID or run ID…");
    expect(search).toHaveAttribute("autocapitalize", "off");
    expect(search).toHaveAttribute("autocorrect", "off");
    expect(search).toHaveAttribute("spellcheck", "false");
    fireEvent.click(rows()[0]);
    fireEvent.paste(search, { clipboardData: { getData: () => value } });
    fireEvent.change(search, { target: { value } });
    expect(search).toHaveValue(value);
    expect(search).toBeEnabled();
    expect(start).toBeDisabled();
    expect(screen.queryByRole("radio", { name: /Same name/ })).toBeNull();
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("pi_rpc_list_sessions_snapshot", {
        query: value.trim(),
        picker: expect.objectContaining({
          scope: expect.any(String),
          generation: expect.any(Number),
        }),
      }),
    );
    expect(await screen.findAllByRole("radio", { name: /Same name/ })).toHaveLength(2);
    for (const row of rows()) expect(row).not.toBeChecked();
    expect(search).toHaveValue(value);
    expect(start).toBeDisabled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("keeps Resume editable through empty, error and Retry states without a blank launch", async () => {
    const { start } = await setup();
    const search = screen.getByLabelText("Search all local sessions");
    expect(screen.queryByRole("group", { name: "Optional AI session overrides" })).toBeNull();
    expect(screen.queryByText("Optional model/thinking overrides")).toBeNull();
    expect(screen.getByText(/Resume restores the session's last-used/)).toBeVisible();
    const normal = mocks.invoke.getMockImplementation()!;
    let fail = true;
    mocks.invoke.mockImplementation((command, args) => {
      if (
        command !== "pi_rpc_list_sessions_snapshot" ||
        (args?.picker as { cancel?: boolean })?.cancel
      )
        return normal(command, args);
      if (fail) return Promise.reject(new Error("unavailable"));
      return Promise.resolve({ sessions: [] });
    });
    fireEvent.change(search, { target: { value: "older" } });
    expect(
      await screen.findByText(/Could not search local AI sessions: unavailable/),
    ).toBeVisible();
    expect(search).toBeEnabled();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No local sessions match the current search.")).toBeVisible();
    expect(start).toBeDisabled();
    fireEvent.change(search, { target: { value: "" } });
    expect(await screen.findByText("No recent AI sessions are available to resume.")).toBeVisible();
    fail = true;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/Could not load recent AI sessions: unavailable/)).toBeVisible();
    expect(start).toBeDisabled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("revokes selection on scope changes even if the same exact file reappears", async () => {
    const { rows, start } = await setup();
    fireEvent.click(rows()[1]);
    expect(start).toBeEnabled();
    fireEvent.click(screen.getByLabelText("Epic"));
    fireEvent.click(screen.getByRole("option", { name: "E0001 — fixture" }));
    expect(start).toBeDisabled();
    await screen.findByRole("radiogroup", { name: "Recent E0001 sessions" });
    expect(rows().every((row) => !row.checked)).toBe(true);
    expect(start).toBeDisabled();
    fireEvent.click(start);
    expect(mocks.start).not.toHaveBeenCalled();
    fireEvent.click(rows()[1]);
    fireEvent.click(start);
    await waitFor(() =>
      expect(mocks.start).toHaveBeenCalledWith(
        expect.objectContaining({
          resumeSession: histories[1],
          epic: undefined,
          guidedCreateTaskIntake: undefined,
        }),
      ),
    );
  });

  it("retains open background rows with an accessible reason and leaves same-label files eligible", async () => {
    const store = makeStore();
    openHistory(store, "first", histories[0].path);
    store.dispatch(sessionConnecting("stale"));
    store.dispatch(sessionPathUpdated({ sessionId: "stale", sessionPath: histories[1].path }));
    const { rows, start } = await setup(store);
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toBeDisabled();
    expect(rows()[0]).toHaveAccessibleDescription("Already open");
    expect(rows()[1]).toBeEnabled();
    fireEvent.click(rows()[0]);
    fireEvent.keyDown(rows()[0], { key: " " });
    expect(rows()[0]).not.toBeChecked();
    expect(start).toBeDisabled();
    expect(mocks.start).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Search all local sessions"), {
      target: { value: "Same" },
    });
    const group = await screen.findByRole("radiogroup", { name: "Matching local AI sessions" });
    expect(within(group).getAllByRole("radio")[0]).toBeDisabled();
    fireEvent.click(rows()[1]);
    fireEvent.click(start);
    await waitFor(() =>
      expect(mocks.start).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "resume", resumeSession: histories[1] }),
      ),
    );
  });

  it("offers a history whose only open tab has ended", async () => {
    const store = makeStore();
    openHistory(store, "first", histories[0].path);
    const { rows, start } = await setup(store);
    expect(rows()[0]).toBeDisabled();
    act(() => {
      store.dispatch(sessionDisconnected("first"));
    });
    expect(rows()[0]).toBeEnabled();
    expect(screen.queryByText("Already open")).toBeNull();
    fireEvent.click(rows()[0]);
    fireEvent.click(start);
    await waitFor(() =>
      expect(mocks.start).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "resume", resumeSession: histories[0] }),
      ),
    );
  });

  it("invalidates a selection on open, retains all-open results, and recovers only after the final tab closes", async () => {
    const { store, rows, start } = await setup();
    fireEvent.click(rows()[0]);
    expect(start).toBeEnabled();
    act(() => {
      openHistory(store, "first", histories[0].path);
      openHistory(store, "second", histories[0].path);
    });
    expect(rows()[0]).toBeDisabled();
    expect(rows()[0]).not.toBeChecked();
    expect(start).toBeDisabled();
    fireEvent.click(screen.getByText("Close first"));
    await waitFor(() => expect(screen.queryByText("Close first")).toBeNull());
    expect(rows()[0]).toBeDisabled();
    fireEvent.click(screen.getByText("Close second"));
    await waitFor(() => expect(rows()[0]).toBeEnabled());
    expect(start).toBeDisabled();
    act(() => {
      openHistory(store, "first", histories[0].path);
      openHistory(store, "second", histories[1].path);
    });
    expect(rows().every((row) => row.disabled)).toBe(true);
    expect(screen.getAllByText("Already open")).toHaveLength(2);
    expect(start).toBeDisabled();
  });

  it("revokes a pending exact-file resolver when the workspace changes and unlocks the dialog", async () => {
    let resolvePath!: (path: string) => void;
    const fallback = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) =>
      command === "pi_rpc_resolve_session_path"
        ? new Promise<string>((resolve) => {
            resolvePath = resolve;
          })
        : fallback(command, args),
    );
    const dialog = (root: string) => (
      <NewPiSessionModeDialog
        workspace={{ ...workspace, root }}
        onStart={mocks.start}
        onCancel={() => {}}
      />
    );
    const view = renderWithProviders(dialog("/first"), { store: makeStore() });
    fireEvent.click(screen.getByLabelText(/Resume existing session/));
    fireEvent.click(await screen.findByRole("radio", { name: /Same name.*one.jsonl/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start resume existing session" }));
    expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();
    view.rerender(dialog("/second"));
    await act(async () => resolvePath(histories[0].path));
    expect(mocks.start).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "Start resume existing session" })).toBeDisabled();
  });

  it("rejects a target that becomes open during exact-path resolution", async () => {
    let resolvePath: (path: string) => void = () => {
      throw new Error("resolver not called");
    };
    const fallback = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) =>
      command === "pi_rpc_resolve_session_path"
        ? new Promise<string>((resolve) => {
            resolvePath = resolve;
          })
        : fallback(command, args),
    );
    const { store, rows, start } = await setup();
    fireEvent.click(rows()[0]);
    fireEvent.click(start);
    await act(async () => {
      openHistory(store, "first", histories[0].path);
      resolvePath(histories[0].path);
    });
    expect(mocks.start).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("already open");
    expect(start).toBeDisabled();
  });

  it("uses current RPC identity after await and does not block unknown identity", async () => {
    const store = makeStore();
    openHistory(store, "first");
    const { rows, start } = await setup(store);
    expect(rows().every((row) => !row.disabled)).toBe(true);
    const fallback = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (command, args) => {
      if (command === "pi_rpc_resolve_session_path") {
        store.dispatch(sessionPathUpdated({ sessionId: "first", sessionPath: histories[0].path }));
        return histories[0].path;
      }
      return fallback(command, args);
    });
    fireEvent.click(rows()[0]);
    fireEvent.click(start);
    await screen.findByRole("alert");
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("reserves a known pending resume target before history/startup publication", async () => {
    const fallback = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) =>
      command === "pi_rpc_load_session_activity" ? new Promise(() => {}) : fallback(command, args),
    );
    const { rows } = await setup();
    fireEvent.click(screen.getByText("Pending resume"));
    await waitFor(() => expect(rows()[0]).toBeDisabled());
    expect(rows()[1]).toBeEnabled();
    expect(mocks.invoke).not.toHaveBeenCalledWith("pi_rpc_start_session", expect.anything());
    const close = screen.getByRole("button", { name: /^Close pi-session-/ });
    fireEvent.click(close);
    await waitFor(() => expect(rows()[0]).toBeEnabled());
  });
});
