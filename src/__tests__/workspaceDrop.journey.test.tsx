import { createRef } from "react";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProjectTreePanel } from "../features/workspace/ui/ProjectTreePanel";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  importDroppedEntries,
  listenWorkspaceFileDrops,
  readWorkspaceDirectory,
  type WorkspaceDropEvent,
} from "../services/workspace";
import {
  createTestStore,
  installResizeObserverMock,
  makeWorkspaceSummary,
  renderWithProviders,
} from "./test-utils";
import type { ProjectTreeNode } from "../types";

vi.mock("../services/workspace");

const root = "/ws";
const folder = `${root}/artifacts`;
const nativePosition = new PhysicalPosition(60, 40);
const hit = vi.fn<(x: number, y: number) => Element | null>();
const originalHit = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
let notify: (event: WorkspaceDropEvent) => void;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("devicePixelRatio", 2);
  installResizeObserverMock();
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hit });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  vi.mocked(listenWorkspaceFileDrops).mockImplementation(async (handler) => {
    notify = handler;
    return () => {};
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalHit) Object.defineProperty(document, "elementFromPoint", originalHit);
  else Reflect.deleteProperty(document, "elementFromPoint");
  if (originalShow) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShow);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});

function entry(
  path: string,
  isDirectory: boolean,
  children: ProjectTreeNode[] = [],
): ProjectTreeNode {
  return {
    id: path,
    name: path.split("/").pop()!,
    path,
    isDirectory,
    isFile: !isDirectory,
    children,
  };
}

function mountTree(enabled = true) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root })));
  renderWithProviders(
    <ProjectTreePanel
      treeRef={createRef()}
      data={[
        entry(folder, true, [entry(`${folder}/existing.txt`, false)]),
        entry(`${root}/epics`, true),
      ]}
      rootPath={root}
      expandedPaths={[folder]}
      loadingDirectories={[]}
      onToggleDirectory={async () => {}}
      onOpenFile={async () => {}}
      onOpenWithSystemApp={async () => {}}
      onCreateDirectory={() => {}}
      onCreateMarkdownFile={() => {}}
      onCreateTextFile={() => {}}
      onDeleteEntry={() => {}}
      projectSelectedPath={null}
      fileDropsEnabled={enabled}
    />,
    { store },
  );
  return store;
}

it("hits the parent of a file and handles each clash before refreshing and selecting the last transfer", async () => {
  const store = mountTree();
  const incoming = ["replace.txt", "both.txt", "skip.txt", "dismiss.txt", "new.txt"].map(
    (name) => `/incoming/${name}`,
  );
  const placed = `${folder}/both 2.txt`;
  vi.mocked(importDroppedEntries)
    .mockResolvedValueOnce([
      ...incoming.slice(0, 4).map((source) => ({
        source,
        status: "conflict" as const,
        destination: `${folder}/${source.split("/").pop()}`,
      })),
      { source: incoming[4], status: "moved", destination: `${folder}/new.txt` },
    ])
    .mockResolvedValueOnce([
      { source: incoming[0], status: "moved", destination: `${folder}/replace.txt` },
      { source: incoming[1], status: "copied", destination: placed },
      { source: incoming[2], status: "skipped" },
      { source: incoming[3], status: "skipped" },
    ]);
  vi.mocked(readWorkspaceDirectory).mockResolvedValue([entry(placed, false)]);
  const file = await screen.findByText("existing.txt");
  hit.mockReturnValue(file);
  act(() => notify({ type: "enter", paths: incoming, position: nativePosition }));
  expect(hit).toHaveBeenLastCalledWith(30, 20);
  const target = screen.getByRole("button", { name: /artifacts/i });
  expect(target).toHaveAttribute("data-workspace-drop-highlight", "true");
  expect(file.closest("button")).not.toHaveAttribute("data-workspace-drop-highlight");
  act(() => notify({ type: "drop", paths: incoming, position: nativePosition }));
  expect(target).not.toHaveAttribute("data-workspace-drop-highlight");
  expect(importDroppedEntries).toHaveBeenCalledWith(
    root,
    folder,
    incoming.map((source) => ({ source })),
  );
  for (const [fileName, choice] of [
    ["replace.txt", "Replace"],
    ["both.txt", "Keep both"],
    ["skip.txt", "Skip"],
    ["dismiss.txt", null],
  ] as const) {
    await waitFor(() => expect(screen.getByText(fileName)).toBeVisible());
    const dialog = screen.getByRole("dialog", { name: "Name conflict" });
    expect(within(dialog).getByText("Replace moves the existing item to the Trash.")).toBeVisible();
    if (choice) fireEvent.click(within(dialog).getByRole("button", { name: choice }));
    else fireEvent(dialog, new Event("cancel", { cancelable: true }));
  }
  await waitFor(() => expect(store.getState().workspace.projectSelectedPath).toBe(placed));
  expect(importDroppedEntries).toHaveBeenCalledTimes(2);
  expect(importDroppedEntries).toHaveBeenLastCalledWith(root, folder, [
    { source: incoming[0], resolution: "replace" },
    { source: incoming[1], resolution: "keepBoth" },
    { source: incoming[2], resolution: "skip" },
    { source: incoming[3], resolution: "skip" },
  ]);
  expect(readWorkspaceDirectory).toHaveBeenCalledWith(folder, false);
  expect(store.getState().workspace.expandedPaths).toContain(folder);
  expect(store.getState().tabs.order).toEqual([]);
});

it("does not highlight a tracked folder, surfaces native refusal, and ignores drops outside the tree", async () => {
  const store = mountTree();
  const paths = ["/incoming/file"];
  const epics = screen.getByRole("button", { name: /epics/i });
  hit.mockReturnValueOnce(document.body).mockReturnValue(epics);
  act(() => notify({ type: "drop", paths, position: nativePosition }));
  expect(importDroppedEntries).not.toHaveBeenCalled();
  act(() => notify({ type: "enter", paths, position: nativePosition }));
  expect(epics).not.toHaveAttribute("data-workspace-drop-highlight");
  vi.mocked(importDroppedEntries).mockRejectedValue("Drop files into Scratch or Artifacts.");
  act(() => notify({ type: "drop", paths, position: nativePosition }));
  await waitFor(() =>
    expect(store.getState().uiPrefs.workspaceError).toContain(
      "Drop files into Scratch or Artifacts.",
    ),
  );
  act(() => notify({ type: "drop", paths: [], position: nativePosition }));
  await waitFor(() =>
    expect(store.getState().uiPrefs.workspaceError).toBe("This app's items can't be dropped."),
  );
  expect(importDroppedEntries).toHaveBeenCalledTimes(1);
  expect(readWorkspaceDirectory).not.toHaveBeenCalled();
});

it("does not subscribe for a hidden Workspace pane", () => {
  mountTree(false);
  expect(listenWorkspaceFileDrops).not.toHaveBeenCalled();
});
