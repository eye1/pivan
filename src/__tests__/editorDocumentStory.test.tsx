import { useEffect, useRef, useState } from "react";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabEditorPane } from "../features/editor/ui/TabEditorPane";
import { useAppSelector } from "../store/hooks";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import { userTabActivated, userTabClosed } from "../features/editor/state/tabsSlice";
import {
  openFile,
  refreshOpenCleanTabsFromDisk,
  saveTabContent,
} from "../features/editor/commands";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { removeWorktreeRequestSet } from "../features/workspace/state/modalSlice";
import { DeleteEntryModal } from "../features/workspace/ui/DeleteEntryModal";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories/index";

// Real document commands, native service wrappers, Redux and React editor wiring.
// Only native transport, Monaco's imperative view and time are replaced.
// This in-memory fixture is NOT durable filesystem or real Monaco evidence.
const transport = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: transport.invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@monaco-editor/react", () => ({
  default: function EditorView(props: {
    defaultValue: string;
    onChange: (value: string) => void;
    onMount: (editor: unknown) => void;
    options: { readOnly: boolean };
  }) {
    const [value, setValue] = useState(props.defaultValue);
    const content = useRef(value);
    const editor = useRef({
      getValue: () => content.current,
      setValue: (next: string) => {
        content.current = next;
        setValue(next);
      },
      getPosition: () => null,
      getSelection: () => null,
      getScrollTop: () => 0,
      getScrollLeft: () => 0,
      saveViewState: () => null,
      restoreViewState: () => {},
      setScrollTop: () => {},
      setScrollLeft: () => {},
      focus: () => {},
    });
    const { onMount } = props;
    useEffect(() => onMount(editor.current), [onMount]);
    return (
      <textarea
        aria-label="Document buffer"
        readOnly={props.options.readOnly}
        value={value}
        onChange={(event) => {
          content.current = event.target.value;
          setValue(event.target.value);
          props.onChange(event.target.value);
        }}
      />
    );
  },
}));

function ConnectedEditor() {
  const tab = useAppSelector(selectActiveTab);
  return tab ? <TabEditorPane key={tab.id} tab={tab} markdownMode="source" /> : null;
}

const path = "/fixture/document.txt";
const otherPath = "/fixture/unrelated.txt";
let files: Map<string, string>;

beforeEach(() => {
  vi.useFakeTimers();
  files = new Map([
    [path, "original"],
    [otherPath, "untouched"],
  ]);
  transport.invoke.mockReset();
  transport.invoke.mockImplementation(
    async (command: string, args: { path: string; content?: string }) => {
      if (command === "read_workspace_file") return files.get(args.path);
      if (command === "write_workspace_file") {
        files.set(args.path, args.content!);
        return;
      }
      throw new Error(`Unexpected native command: ${command}`);
    },
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function openEditor() {
  const store = createTestStore();
  await store.dispatch(openFile({ path, source: "project" }));
  renderWithProviders(<ConnectedEditor />, { store });
  const id = store.getState().tabs.activeTabId!;
  return { store, id };
}

it.each(["/outside/example.md", "/outside/example.png"])(
  "uses the production adapter for outside handoff without opening a tab: %s",
  async (outside) => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture" })));
    transport.invoke.mockImplementation(
      async (command: string, args: { workspace?: string; path: string; log?: boolean }) => {
        if (command === "read_workspace_file" || command === "read_workspace_asset_data_url")
          throw new Error("outside");
        if (command === "open_outside_preview_in_default_app") {
          expect(args).toEqual({ workspace: "/fixture", path: outside, log: false });
          return true;
        }
        throw new Error(`Unexpected native command: ${command}`);
      },
    );
    await store.dispatch(openFile({ path: outside, source: "task-cockpit" }));
    expect(Object.values(store.getState().tabs.byId)).toHaveLength(0);
    expect(store.getState().recents.entries).toHaveLength(0);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
    expect(
      transport.invoke.mock.calls.filter(
        ([name]) => name === "open_outside_preview_in_default_app",
      ),
    ).toHaveLength(1);
  },
);

it("does not hand off after a newer document navigation", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture" })));
  let rejectRead!: (reason: Error) => void;
  transport.invoke.mockImplementation((command: string) => {
    if (command === "read_workspace_file")
      return new Promise((_resolve, reject) => {
        rejectRead = reject;
      });
    throw new Error(`Unexpected native command: ${command}`);
  });
  const pending = store.dispatch(openFile({ path: "/outside/a.md", source: "task-cockpit" }));
  // Explicit Editor navigation advances the same activation generation.
  store.dispatch(userTabActivated(null));
  rejectRead(new Error("outside"));
  await pending;
  expect(
    transport.invoke.mock.calls.some(([name]) => name === "open_outside_preview_in_default_app"),
  ).toBe(false);
});

it("does not hand off an aborted open", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture" })));
  let rejectRead!: (reason: Error) => void;
  transport.invoke.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectRead = reject;
      }),
  );
  const pending = store.dispatch(openFile({ path: "/outside/a.md", source: "project" }));
  pending.abort();
  rejectRead(new Error("outside"));
  await pending;
  await Promise.resolve();
  expect(
    transport.invoke.mock.calls.some(([name]) => name === "open_outside_preview_in_default_app"),
  ).toBe(false);
});

it("keeps a handled missing-file error after a Markdown link click", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture" })));
  const markdown = "/fixture/links.md";
  transport.invoke.mockImplementation(async (command: string, args: { path: string }) => {
    if (command === "read_workspace_file" && args.path === markdown) return "[Missing](missing.md)";
    if (command === "read_workspace_file") throw new Error("missing fixture");
    if (command === "open_outside_preview_in_default_app") return false;
    throw new Error(`Unexpected native command: ${command}`);
  });
  await store.dispatch(openFile({ path: markdown, source: "project" }));
  const tab = Object.values(store.getState().tabs.byId)[0]!;
  renderWithProviders(<TabEditorPane tab={tab} markdownMode="preview" />, { store });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Missing" }));
  });
  expect(store.getState().uiPrefs.workspaceError).toContain("missing fixture");
  expect(Object.keys(store.getState().tabs.byId)).toHaveLength(1);
});

it("preserves the connected open/edit/autosave/close/reopen story and unrelated state", async () => {
  const { store, id } = await openEditor();
  const selection = store.getState().selection;
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "edited" } });
  expect(store.getState().tabs.byId[id].isDirty).toBe(true);
  expect(store.getState().tabs.byId[id].content).toBe("original");
  await act(() => vi.advanceTimersByTimeAsync(750));
  expect(files.get(path)).toBe("edited");
  expect(store.getState().tabs.byId[id]).toMatchObject({
    content: "edited",
    savedContent: "edited",
    isDirty: false,
  });
  act(() => {
    store.dispatch(userTabClosed(id));
  });
  await act(async () => {
    await store.dispatch(openFile({ path, source: "project" }));
  });
  expect(store.getState().tabs.activeTabId).toBe(id);
  expect(screen.getByRole("textbox")).toHaveValue("edited");
  expect(files.get(otherPath)).toBe("untouched");
  expect(store.getState().selection).toEqual(selection);
});

it("preserves a failed-save buffer against external refresh and rejects read-only writes", async () => {
  const { store, id } = await openEditor();
  transport.invoke.mockRejectedValueOnce(new Error("write denied"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "unsaved" } });
  await act(() => vi.advanceTimersByTimeAsync(750));
  expect(screen.getByRole("textbox")).toHaveValue("unsaved");
  expect(store.getState().tabs.byId[id]).toMatchObject({ savedContent: "original", isDirty: true });
  expect(store.getState().uiPrefs.workspaceError).toContain("write denied");
  files.set(path, "external");
  await act(async () => {
    await store.dispatch(refreshOpenCleanTabsFromDisk(path));
  });
  expect(screen.getByRole("textbox")).toHaveValue("unsaved");
  await act(async () => {
    await store.dispatch(openFile({ path: otherPath, source: "task-artifact" }));
  });
  const readonlyId = store.getState().tabs.activeTabId!;
  await act(async () => {
    await store.dispatch(
      saveTabContent({ tabId: readonlyId, path: otherPath, content: "forbidden" }),
    );
  });
  expect(files.get(otherPath)).toBe("untouched");
  expect(store.getState().tabs.byId[readonlyId].isReadOnly).toBe(true);
});

it.each([false, true])(
  "repository inspection never autosaves with catalog=%s",
  async (catalogLoaded) => {
    const checkout = {
      path: "/canonical repositories/pivan",
      repository: "pivan",
      name: "pivan",
      kind: "primary" as const,
    };
    const repositoryPath = `${checkout.path}/docs/overview.md`;
    files.set(repositoryPath, "repository content");
    const store = createTestStore({
      sourceBrowser: {
        ...sourceBrowserSlice.getInitialState(),
        catalog: catalogLoaded ? [checkout] : [],
      },
    });
    await store.dispatch(openFile({ path: repositoryPath, source: "task-cockpit" }));
    renderWithProviders(<ConnectedEditor />, { store });
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    expect(screen.getByRole("textbox")).toHaveValue("repository content");
    // Even a synthetic view change cannot turn inspection into a write/autosave.
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "forbidden" } });
    await act(() => vi.advanceTimersByTimeAsync(1500));
    const id = store.getState().tabs.activeTabId!;
    await store.dispatch(saveTabContent({ tabId: id, path: repositoryPath, content: "forbidden" }));
    expect(files.get(repositoryPath)).toBe("repository content");
    expect(transport.invoke.mock.calls.map(([command]) => command)).toEqual([
      "read_workspace_file",
    ]);
    expect(store.getState().tabs.byId[id]).toMatchObject({
      isReadOnly: true,
      isDirty: false,
      sourceCheckout: undefined,
    });
  },
);

it("requires loss intent on the real wire, pauses saves and retains the live removed buffer", async () => {
  const checkout = {
    path: "/worktrees/repo/task",
    repository: "repo",
    name: "task",
    kind: "worktree" as const,
  };
  const sourcePath = `${checkout.path}/note.txt`;
  let diskExists = true;
  const result = {
    state: "eligible",
    workspace: "/fixture",
    checkout: checkout.path,
    repository: "repo",
    branch: "feature",
    reason: "Physical identity verified",
    token: "a".repeat(64),
  };
  transport.invoke.mockImplementation(
    async (command: string, args: { request: Record<string, unknown> }) => {
      if (command === "source_worktree") {
        if (args.request.operation === "inspectDestructive") return result;
        expect(args.request).toEqual({
          operation: "removeDestructive",
          workspace: "/fixture",
          checkout: checkout.path,
          expected: result.token,
          confirmation: "discard-worktree",
        });
        diskExists = false;
        return { ...result, state: "removed" };
      }
      if (command === "source_browser") {
        if (args.request.operation === "read") return "original";
        if (args.request.operation === "catalog") return [];
      }
      throw new Error(`Unexpected effect ${command}: ${JSON.stringify(args)}`);
    },
  );
  const store = createTestStore({
    sourceBrowser: {
      ...sourceBrowserSlice.getInitialState(),
      workspaceRoot: "/fixture",
      catalog: [checkout],
    },
  });
  await store.dispatch(
    openFile({ path: sourcePath, source: "project", sourceCheckout: checkout.path }),
  );
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  renderWithProviders(
    <>
      <ConnectedEditor />
      <DeleteEntryModal />
    </>,
    { store },
  );
  const id = store.getState().tabs.activeTabId!;
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "precious unsaved text" } });
  await act(async () => {
    store.dispatch(
      removeWorktreeRequestSet({
        id: "loss",
        workspace: "/fixture",
        checkout,
        generation: 0,
        operation: "idle",
        result: null,
        error: null,
      }),
    );
  });
  await act(() => vi.advanceTimersByTimeAsync(750));
  expect(diskExists).toBe(true);
  expect(screen.getByRole("button", { name: "Remove worktree" })).not.toBeDisabled();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
  });
  expect(diskExists).toBe(false);
  expect(screen.getByRole("textbox")).toHaveValue("precious unsaved text");
  expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
  expect(store.getState().tabs.byId[id]).toMatchObject({ isDirty: true, isReadOnly: true });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await act(async () => {
    await store.dispatch(
      saveTabContent({ tabId: id, path: sourcePath, content: "must not recreate" }),
    );
    await store.dispatch(refreshOpenCleanTabsFromDisk({ sourcePath }));
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(screen.getByRole("textbox")).toHaveValue("precious unsaved text");
  expect(
    transport.invoke.mock.calls.filter(
      ([command, args]) =>
        command === "source_browser" &&
        (args as { request: { operation: string } }).request.operation === "write",
    ),
  ).toEqual([]);
});

describe("delayed document IO safety baseline", () => {
  it("does not overwrite newer keystrokes when an older autosave finishes", async () => {
    const { store, id } = await openEditor();
    let finishWrite!: () => void;
    transport.invoke.mockImplementationOnce(
      (_command: string, args: { path: string; content: string }) =>
        new Promise<void>((resolve) => {
          finishWrite = () => {
            files.set(args.path, args.content);
            resolve();
          };
        }),
    );
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "first edit" } });
    await act(() => vi.advanceTimersByTimeAsync(750));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "newer unsaved edit" } });
    expect(screen.getByRole("textbox")).toHaveValue("newer unsaved edit");
    await act(async () => {
      finishWrite();
    });
    expect(files.get(path)).toBe("first edit");
    expect(screen.getByRole("textbox")).toHaveValue("newer unsaved edit");
    expect(store.getState().tabs.byId[id].isDirty).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(750));
    expect(files.get(path)).toBe("newer unsaved edit");
    expect(files.get(otherPath)).toBe("untouched");
  });
});
