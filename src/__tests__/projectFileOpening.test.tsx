import { createRef } from "react";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../surfaces/Sidebar";
import { ToolLogText } from "../features/session-interaction/ui/ToolLogText";
import { openFile, openFileWithSystemApp, saveTabContent } from "../features/editor/commands";
import {
  logAutoRefreshChanged,
  tabEditorSnapshotCaptured,
  userTabClosed,
} from "../features/editor/state/tabsSlice";
import { workspaceLoaded, directoryLoaded } from "../features/workspace/state/workspaceSlice";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { sidebarViewChanged } from "../store/slices/uiPrefsSlice";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import { installResizeObserverMock, makeWorkspaceSummary, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import type { LogTailSnapshot } from "../shared/logTail";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const checkout = "/repos/app";
const catalog = [{ path: checkout, name: "app", repository: "app", kind: "primary" as const }];
const file = (path: string) => ({
  path,
  name: path.split("/").pop()!,
  isDirectory: false,
  isFile: true,
});
const tail = (path: string): LogTailSnapshot => ({
  state: "ready",
  path,
  text: "bounded log",
  message: null,
  size: 11,
  start: 0,
  version: "device:inode",
  omittedPrefix: false,
});
function fixture() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  store.dispatch(
    directoryLoaded({ path: "/ws", entries: [file("/ws/workspace.log"), file("/ws/note.txt")] }),
  );
  const actions = sourceBrowserSlice.actions;
  store.dispatch(actions.requestStarted({ path: "pivan:sources", id: "catalog" }));
  store.dispatch(
    actions.requestSettled({
      path: "pivan:sources",
      id: "catalog",
      generation: store.getState().sourceBrowser.generation,
      catalog,
    }),
  );
  store.dispatch(actions.requestStarted({ path: checkout, id: "files" }));
  store.dispatch(
    actions.requestSettled({
      path: checkout,
      id: "files",
      generation: store.getState().sourceBrowser.generation,
      entries: [file(`${checkout}/source.log`), file(`${checkout}/code.ts`)],
    }),
  );
  for (const path of ["pivan:sources", "pivan:repository:app", checkout])
    store.dispatch(actions.expansionChanged({ path, open: true }));
  store.dispatch(sidebarViewChanged("project"));
  return store;
}
const sidebar = () => (
  <Sidebar
    isFileSearchVisible={false}
    setIsFileSearchVisible={vi.fn()}
    fileSearchQuery=""
    setFileSearchQuery={vi.fn()}
    fileSearchResults={[]}
    isSearchingFiles={false}
    projectTreeRef={createRef()}
    fileSearchInputRef={createRef()}
  />
);
beforeEach(() => {
  installResizeObserverMock();
  invoke.mockReset();
  invoke.mockImplementation(async (command, payload) => {
    if (command === "read_log_tail") return tail(payload.request.path);
    if (command === "read_workspace_file") return "normal text";
    if (command === "read_workspace_asset_data_url") return "data:image/png;base64,abc";
    if (command === "open_workspace_path_in_default_app") return;
    if (command === "source_browser") {
      if (payload.request.operation === "catalog") return catalog;
      if (payload.request.operation === "read")
        return payload.request.image ? "data:image/png;base64,abc" : "source text";
      if (payload.request.operation === "list")
        return [file(`${checkout}/source.log`), file(`${checkout}/code.ts`)];
      if (payload.request.operation === "open") return;
    }
    throw new Error(`Unexpected IO: ${command}`);
  });
});
afterEach(cleanup);

describe("shared project opening via real trees and tool links", () => {
  it.each(["workspace", "sources"] as const)(
    "%s tree and tool activation reuse a log preview and preserve dirty neighbors",
    async (tree) => {
      const store = fixture();
      const path = tree === "workspace" ? "/ws/workspace.log" : `${checkout}/source.log`;
      await store.dispatch(openFile({ path: "/ws/note.txt", source: "project" }));
      const dirtyId = selectActiveTab(store.getState())!.id;
      store.dispatch(
        tabEditorSnapshotCaptured({ tabId: dirtyId, content: "unsaved neighbor", viewState: null }),
      );
      renderWithProviders(
        <>
          {sidebar()}
          <ToolLogText
            text={path}
            mode="output"
            origin={{
              workspaceRoot: "/ws",
              cwd: "/ws",
              values: {},
              sessionId: "fixture",
              toolCallId: "output",
            }}
          />
        </>,
        { store },
      );
      if (tree === "sources") {
        fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
        await waitFor(() => expect(store.getState().sourceBrowser.requests).toEqual({}));
      }
      fireEvent.click(
        await within(screen.getByRole("complementary")).findByRole("button", {
          name: new RegExp(tree === "workspace" ? "workspace\\.log" : "source\\.log"),
        }),
      );
      await waitFor(() => expect(selectActiveTab(store.getState())?.kind).toBe("log-preview"));
      const preview = selectActiveTab(store.getState())!;
      expect(preview).toMatchObject({
        path,
        workspace: "/ws",
        autoRefresh: true,
        isReadOnly: true,
        content: "",
      });
      expect(invoke).toHaveBeenCalledWith("read_log_tail", { request: { workspace: "/ws", path } });
      act(() => store.dispatch(logAutoRefreshChanged({ tabId: preview.id, enabled: false })));
      fireEvent.click(screen.getByRole("button", { name: path }));
      await waitFor(() =>
        expect(selectActiveTab(store.getState())).toMatchObject({
          id: preview.id,
          autoRefresh: false,
        }),
      );
      expect(invoke.mock.calls.filter(([name]) => name === "read_log_tail")).toHaveLength(1);
      expect(store.getState().tabs.byId[dirtyId]).toMatchObject({
        content: "unsaved neighbor",
        isDirty: true,
      });
      await store.dispatch(saveTabContent({ tabId: preview.id, path, content: "must not write" }));
      expect(
        invoke.mock.calls.some(
          ([name, payload]) =>
            name === "write_workspace_file" ||
            (name === "source_browser" && payload.request.operation === "write"),
        ),
      ).toBe(false);
      act(() => store.dispatch(userTabClosed(preview.id)));
      fireEvent.click(screen.getByRole("button", { name: path }));
      await waitFor(() =>
        expect(selectActiveTab(store.getState())).toMatchObject({
          kind: "log-preview",
          autoRefresh: true,
        }),
      );
      const reopened = selectActiveTab(store.getState())!;
      fireEvent.click(
        within(screen.getByRole("complementary")).getByRole("button", {
          name: new RegExp(tree === "workspace" ? "workspace\\.log" : "source\\.log"),
        }),
      );
      await waitFor(() => expect(selectActiveTab(store.getState())?.id).toBe(reopened.id));
      expect(store.getState().tabs.order).toHaveLength(2);
      if (tree === "sources") expect(store.getState().sourceBrowser.selected).toBe(path);
    },
  );

  it.each([
    "note.txt",
    "note.md",
    "code.ts",
    "picture.png",
    "bundle.dmg",
    "output.log.txt",
    "events.jsonl",
  ])("tool output %s uses ordinary workspace routing", async (name) => {
    const store = fixture(),
      path = `/ws/${name}`;
    renderWithProviders(<ToolLogText text={path} mode="output" />, { store });
    const link = screen.getByRole("button", { name: path });
    expect(link).toHaveAttribute("title", `Open file: ${path}`);
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.click(link);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(invoke.mock.calls.some(([command]) => command === "read_log_tail")).toBe(false);
    if (name.endsWith(".dmg")) {
      expect(invoke).toHaveBeenCalledWith("open_workspace_path_in_default_app", { path });
      expect(store.getState().tabs.order).toHaveLength(0);
    } else {
      expect(selectActiveTab(store.getState())).toMatchObject({
        path,
        kind: "project-file",
        isReadOnly: name.endsWith(".png"),
        isImage: name.endsWith(".png"),
      });
    }
  });

  it("non-log tool paths select the same Sources checkout as tree opening", async () => {
    const store = fixture(),
      path = `${checkout}/code.ts`;
    renderWithProviders(
      <>
        {sidebar()}
        <ToolLogText
          text={`cat > ${path}`}
          mode="input"
          origin={{
            workspaceRoot: "/ws",
            cwd: checkout,
            values: {},
            sessionId: "fixture",
            toolCallId: "input",
          }}
        />
      </>,
      { store },
    );
    fireEvent.click(screen.getByRole("button", { name: path }));
    await waitFor(() =>
      expect(selectActiveTab(store.getState())).toMatchObject({
        sourceCheckout: checkout,
        kind: "project-file",
        content: "source text",
      }),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
    await waitFor(() => expect(store.getState().sourceBrowser.requests).toEqual({}));
    fireEvent.click(
      await within(screen.getByRole("complementary")).findByRole("button", { name: /code\.ts/ }),
    );
    await waitFor(() =>
      expect(
        invoke.mock.calls.filter(
          ([name, payload]) => name === "source_browser" && payload.request.operation === "read",
        ),
      ).toHaveLength(2),
    );
    expect(store.getState().tabs.order).toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith("source_browser", {
      request: { operation: "read", checkout, path, image: false },
    });
  });

  it("project-only final extension routing leaves artifact and explicit system intent unchanged", async () => {
    const store = fixture();
    await store.dispatch(openFile({ path: "/ws/FILE.LOG", source: "project" }));
    expect(selectActiveTab(store.getState())?.kind).toBe("log-preview");
    await store.dispatch(openFile({ path: "/ws/FILE.LOG", source: "task-cockpit" }));
    expect(selectActiveTab(store.getState())?.kind).toBe("task-artifact");
    await store.dispatch(openFileWithSystemApp({ path: "/ws/FILE.LOG" }));
    expect(invoke).toHaveBeenCalledWith("open_workspace_path_in_default_app", {
      path: "/ws/FILE.LOG",
    });
    await store.dispatch(openFile({ path: "/ws/folder.log/no-extension", source: "project" }));
    expect(invoke).toHaveBeenCalledWith("open_workspace_path_in_default_app", {
      path: "/ws/folder.log/no-extension",
    });
    expect(invoke.mock.calls.filter(([name]) => name === "read_log_tail")).toHaveLength(1);
  });

  it("no selected workspace never falls back for a project log", async () => {
    const store = createTestStore();
    await store.dispatch(openFile({ path: "/tmp/missing.log", source: "project" }));
    expect(invoke).not.toHaveBeenCalled();
    expect(store.getState().tabs.order).toHaveLength(0);
  });

  it("ordinary-reader rejection remains truthful when native fallback is ineligible", async () => {
    const store = fixture();
    invoke.mockImplementation(async (command) => {
      if (command === "open_outside_preview_in_default_app") return false;
      throw new Error("outside ordinary reader authority");
    });
    renderWithProviders(<ToolLogText text="/tmp/unavailable.txt" mode="output" />, { store });
    fireEvent.click(screen.getByRole("button", { name: "/tmp/unavailable.txt" }));
    await waitFor(() =>
      expect(store.getState().uiPrefs.workspaceError).toContain(
        "outside ordinary reader authority",
      ),
    );
    expect(invoke.mock.calls).toEqual([
      ["read_workspace_file", { path: "/tmp/unavailable.txt" }],
      [
        "open_outside_preview_in_default_app",
        { workspace: "/ws", path: "/tmp/unavailable.txt", log: false },
      ],
    ]);
    expect(store.getState().tabs.order).toHaveLength(0);
  });
});
