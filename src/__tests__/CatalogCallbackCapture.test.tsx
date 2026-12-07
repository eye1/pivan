import { type ComponentProps } from "react";
import { Provider } from "react-redux";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../surfaces/Sidebar";
import { EditorArea } from "../surfaces/EditorArea";
import { useEditorKanban } from "../app/hooks/useEditorKanban";

function EditorAreaFixture() {
  return <EditorArea kanban={useEditorKanban(true)} />;
}
import { ProjectTreePanel } from "../features/workspace/ui/ProjectTreePanel";
import { EpicTaskGroup } from "../features/workspace/ui/EpicTaskGroup";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { sidebarViewChanged } from "../store/slices/uiPrefsSlice";
import { createTestStore, makeEpicSummary, makeWorkspaceSummary } from "./factories";
import { capturedBindings } from "./callbackCapture";

const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});

vi.mock("../features/session-launch/hooks/usePiSessionShell", async (original) => ({
  ...(await original<typeof import("../features/session-launch/hooks/usePiSessionShell")>()),
  usePiSessionShell: () => shell.value,
}));
vi.mock("../features/workspace/ui/ProjectTreePanel", () => ({
  ProjectTreePanel: vi.fn(() => null),
}));
vi.mock("../features/workspace/ui/SourcesTreePanel", () => ({ SourcesTreePanel: () => null }));
vi.mock("../features/workspace/ui/EpicTaskGroup", () => ({ EpicTaskGroup: vi.fn(() => null) }));
vi.mock("../app/EditorKanban", () => ({
  EditorKanbanBoard: () => null,
  EditorKanbanToolbar: () => null,
}));
vi.mock("../features/preferences/ui/MemoryIndicator", () => ({ MemoryIndicator: () => null }));
vi.mock("../services/about", () => ({ onShowAbout: vi.fn(async () => () => undefined) }));
vi.mock("../features/session-launch/ui/NewPiSessionModeDialog", () => ({
  NewPiSessionModeDialog: ({ onCancel }: { onCancel: () => void }) => (
    <button onClick={onCancel}>Cancel fixture intake</button>
  ),
}));

const sidebarProps: ComponentProps<typeof Sidebar> = {
  isFileSearchVisible: false,
  setIsFileSearchVisible: () => undefined,
  fileSearchQuery: "",
  setFileSearchQuery: () => undefined,
  fileSearchResults: [],
  isSearchingFiles: false,
  projectTreeRef: { current: null },
  fileSearchInputRef: { current: null },
};

function workspace(version: number) {
  return makeWorkspaceSummary({
    root: "/catalog-callback-fixture",
    currentUser: { name: `fixture-${version}`, error: null },
    epics: [makeEpicSummary({ slug: `fixture-${version}` })],
  });
}

function fixture() {
  const store = createTestStore();
  store.dispatch(summaryRefreshed(workspace(0)));
  return {
    store,
    refresh(version: number) {
      act(() => {
        store.dispatch(summaryRefreshed(workspace(version)));
      });
    },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("catalog-bearing surface callback scopes", () => {
  it("keeps the actual stable Sidebar file action outside catalog grouping", async () => {
    const f = fixture();
    f.store.dispatch(sidebarViewChanged("project"));
    const view = render(
      <Provider stabilityCheck="always" store={f.store}>
        <Sidebar {...sidebarProps} />
      </Provider>,
    );
    const initial = vi.mocked(ProjectTreePanel).mock.calls.slice(-1)[0]?.[0].onOpenFile;
    if (!initial) throw new Error("project-tree-not-mounted");
    for (let i = 1; i <= 4; i += 1) f.refresh(i);
    expect(vi.mocked(ProjectTreePanel).mock.calls.slice(-1)[0]?.[0].onOpenFile).toBe(initial);
    view.unmount();
    const bindings = await capturedBindings(initial);
    expect(bindings).toContain("dispatch");
    expect(bindings).not.toContain("workspaceSummary");
    expect(bindings).not.toContain("groupedEpics");
  });

  it("still projects replacement catalogs into Sidebar epic groups", () => {
    const f = fixture();
    f.store.dispatch(sidebarViewChanged("tasks"));
    render(
      <Provider stabilityCheck="always" store={f.store}>
        <Sidebar {...sidebarProps} />
      </Provider>,
    );
    for (let i = 1; i <= 4; i += 1) f.refresh(i);
    const epics = vi
      .mocked(EpicTaskGroup)
      .mock.calls.slice(-3)
      .flatMap(([props]) => props.epics);
    expect(epics.map((epic) => epic.slug)).toContain("fixture-4");
    expect(epics.map((epic) => epic.slug)).not.toContain("fixture-0");
  });

  it("keeps the installed Editor shortcut outside launch objects and preserves its lifetime", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const f = fixture();
    const view = render(
      <Provider stabilityCheck="always" store={f.store}>
        <EditorAreaFixture />
      </Provider>,
    );
    const registrations = () =>
      add.mock.calls.filter(
        ([event, , options]) =>
          event === "keydown" && typeof options === "object" && options.capture === true,
      );
    expect(registrations()).toHaveLength(1);
    const handler = registrations()[0][1];
    if (typeof handler !== "function") throw new Error("shortcut-not-a-function");
    for (let i = 1; i <= 4; i += 1) f.refresh(i);
    expect(registrations()).toHaveLength(1);
    fireEvent.keyDown(window, { key: "n", metaKey: true, shiftKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Cancel fixture intake" }));
    expect(screen.queryByRole("button", { name: "Cancel fixture intake" })).toBeNull();
    view.unmount();
    expect(remove).toHaveBeenCalledWith("keydown", handler, { capture: true });
    const bindings = await capturedBindings(handler);
    expect(bindings).toContain("handleNewPiSession");
    expect(bindings).not.toContain("piSessionLaunchActions");
    expect(bindings).not.toContain("workspaceSummary");
  });
});
