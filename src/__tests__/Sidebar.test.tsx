import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Sidebar } from "../surfaces/Sidebar";

// Stub out child components and hooks that depend on Tauri
vi.mock("../components/ProjectTreePanel", () => ({
  FileSearchResults: () => null,
  ProjectTreePanel: () => null,
}));

vi.mock("../hooks/useCommitAndPushAction", () => ({
  useCommitAndPushAction: () => ({
    isCommittingAll: false,
    commitNotice: null,
    handleCommitAndPushAll: vi.fn(),
  }),
}));

vi.mock("../sharedComponents", () => ({
  EmptyState: ({ title, body }: { title: string; body: string }) => (
    <div data-testid="empty-state">
      <div>{title}</div>
      <div>{body}</div>
    </div>
  ),
  TaskProgressBar: () => null,
  TaskStatusBadge: () => null,
}));

describe("Sidebar", () => {
  let handlers: any;

  beforeEach(() => {
    handlers = {
      onToggleEpic: vi.fn(),
      onOpenTask: vi.fn(),
      onOpenTaskArtifact: vi.fn(),
      onRevealTask: vi.fn(),
      onRevealEpic: vi.fn(),
      onOpenFile: vi.fn(),
      onToggleDirectory: vi.fn(),
      onCreateDirectory: vi.fn(),
      onCreateMarkdownFile: vi.fn(),
      onCreateTextFile: vi.fn(),
      onDeleteEntry: vi.fn(),
      onRefreshWorkspaceSummary: vi.fn(),
      onRefreshProjectTree: vi.fn(),
      onRefreshGitStatus: vi.fn(),
      onCommitAndPushAll: vi.fn(),
      onOpenGitDiff: vi.fn(),
      onToggleCockpit: vi.fn(),
      onToggleDictation: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
  });

  const baseProps = () => ({
    sidebarView: "tasks" as const,
    setSidebarView: vi.fn(),
    isLiveCockpitOpen: false,
    dictationState: { kind: "idle" as const },
    isDictationListening: false,
    workspaceRoot: "/workspace",
    groupedEpics: {
      ongoing: [],
      activeInitiatives: [],
      completedInitiatives: [],
    },
    selectedEpicId: null,
    highlightedTaskPath: null,
    hideDone: false,
    setHideDone: vi.fn(),
    gitStatus: null,
    isLoadingGitStatus: false,
    groupedGitFiles: { changed: [], added: [] },
    selectedDiffPath: null,
    isFileSearchVisible: false,
    setIsFileSearchVisible: vi.fn(),
    fileSearchQuery: "",
    setFileSearchQuery: vi.fn(),
    fileSearchResults: [],
    isSearchingFiles: false,
    projectTreeRef: { current: null },
    projectTreeData: [],
    expandedPaths: [],
    loadingDirectories: [],
    projectSelection: null,
    fileSearchInputRef: { current: null },
    handlers,
  });

  it("renders the three tab buttons", () => {
    render(<Sidebar {...baseProps()} />);
    const taskElements = screen.getAllByText("Tasks");
    const fileElements = screen.getAllByText("Files");
    const diffElements = screen.getAllByText("Diff");
    expect(taskElements.length).toBeGreaterThanOrEqual(1);
    expect(fileElements.length).toBeGreaterThanOrEqual(1);
    expect(diffElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders Cockpit button", () => {
    render(<Sidebar {...baseProps()} />);
    const cockpitElements = screen.getAllByText("Cockpit");
    expect(cockpitElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders task surface when sidebarView is tasks and workspace is available", () => {
    render(<Sidebar {...baseProps()} />);
    // Section title "Tasks" appears in the tab strip AND in the body
    const taskElements = screen.getAllByText("Tasks");
    expect(taskElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders project tree when sidebarView is project", () => {
    render(<Sidebar {...baseProps()} sidebarView="project" />);
    const fileElements = screen.getAllByText("Files");
    expect(fileElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders diff view when sidebarView is diff", () => {
    render(<Sidebar {...baseProps()} sidebarView="diff" />);
    const diffElements = screen.getAllByText("Diff");
    expect(diffElements.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId("empty-state")).toBeDefined();
  });

  it("renders empty state when no workspace root", () => {
    const props = { ...baseProps(), workspaceRoot: null };
    render(<Sidebar {...props} />);
    expect(screen.getAllByTestId("empty-state").length).toBeGreaterThanOrEqual(1);
  });

  it("renders Dictation button when idle", () => {
    render(<Sidebar {...baseProps()} />);
    const dictateElements = screen.getAllByText("Dictate");
    expect(dictateElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders Dictation button as Stop when listening", () => {
    render(<Sidebar {...baseProps()} isDictationListening={true} />);
    const stopElements = screen.getAllByText("Stop");
    expect(stopElements.length).toBeGreaterThanOrEqual(1);
  });

  it("calls onToggleDictation when Dictation button clicked", () => {
    render(<Sidebar {...baseProps()} />);
    const btn = screen.getByLabelText("Start dictation");
    btn.click();
    expect(handlers.onToggleDictation).toHaveBeenCalled();
  });
});
