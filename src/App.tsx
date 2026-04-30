import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { type TreeApi } from "react-arborist";
import "@xterm/xterm/css/xterm.css";
import "./App.css";
import type {
  CreateEntryRequest,
  DeleteEntryRequest,
  EpicSummary,
  FileSearchResult,
  FileTreeEntry,
  GitRepoStatus,
  HarnessGuiEvent,
  MarkdownMode,
  OpenTab,
  ProjectTreeNode,
  SidebarView,
  TaskSummary,
  WorkspaceSummary,
} from "./types";
import {
  FOLLOW_HARNESS_STORAGE_KEY,
  HIDE_DONE_STORAGE_KEY,
  LIVE_COCKPIT_TAB_ID,
  SIDEBAR_VIEW_STORAGE_KEY,
  SIDEBAR_WIDTH_STORAGE_KEY,
  TERMINAL_HEIGHT_STORAGE_KEY,
  WINDOW_BOUNDS_STORAGE_KEY,
} from "./types";
import {
  buildAncestorPaths,
  buildProjectTree,
  buildTabId,
  clamp,
  computeEpicProgressPercent,
  filterVisibleTasks,
  findTaskForPath,
  inferLanguage,
  isCompletedEpic,
  isExternalUrl,
  isImagePath,
  isNewGitStatus,
  isOngoingEpic,
  isTextPreviewPath,
  joinPath,
  normalizeNewFileName,
  readStoredBoolean,
  readStoredNumber,
  readStoredSidebarView,
  resolveMarkdownPath,
} from "./parsers";
import { Sidebar, type SidebarHandlers } from "./Sidebar";
import { EditorArea, type EditorHandlers } from "./EditorArea";
import { TerminalPanel } from "./TerminalPanel";

function App() {
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [sidebarView, setSidebarView] = useState<SidebarView>(() => readStoredSidebarView());
  const [selectedEpicId, setSelectedEpicId] = useState<string | null>(null);
  const [selectedTaskPath, setSelectedTaskPath] = useState<string | null>(null);
  const [browsedTaskPath, setBrowsedTaskPath] = useState<string | null>(null);
  const [directoryEntries, setDirectoryEntries] = useState<Record<string, FileTreeEntry[]>>({});
  const [expandedPaths, setExpandedPaths] = useState<string[]>([]);
  const [loadingDirectories, setLoadingDirectories] = useState<string[]>([]);
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [markdownMode, setMarkdownMode] = useState<MarkdownMode>("split");
  const [gitStatus, setGitStatus] = useState<GitRepoStatus | null>(null);
  const [selectedDiffPath, setSelectedDiffPath] = useState<string | null>(null);
  const [markdownDiff, setMarkdownDiff] = useState<{ original: string; modified: string } | null>(null);
  const [followHarness, setFollowHarness] = useState<boolean>(() => readStoredBoolean(FOLLOW_HARNESS_STORAGE_KEY, true));
  const [activeTerminalSessionId, setActiveTerminalSessionId] = useState<number | null>(null);
  const [liveTerminalSessionId, setLiveTerminalSessionId] = useState<number | null>(null);
  const [terminalSessionTaskPaths, setTerminalSessionTaskPaths] = useState<Record<number, string | null>>({});
  const [isLoadingGitStatus, setIsLoadingGitStatus] = useState(false);
  const [isLoadingDiff, setIsLoadingDiff] = useState(false);
  const [markdownDiffNotice, setMarkdownDiffNotice] = useState<string | null>(null);
  const [hideDone, setHideDone] = useState<boolean>(() => readStoredBoolean(HIDE_DONE_STORAGE_KEY, false));
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readStoredNumber(SIDEBAR_WIDTH_STORAGE_KEY, 320));
  const [terminalHeight, setTerminalHeight] = useState<number>(() => readStoredNumber(TERMINAL_HEIGHT_STORAGE_KEY, 260));
  const [createEntryRequest, setCreateEntryRequest] = useState<CreateEntryRequest | null>(null);
  const [deleteEntryRequest, setDeleteEntryRequest] = useState<DeleteEntryRequest | null>(null);
  const [isFileSearchVisible, setIsFileSearchVisible] = useState(false);
  const [fileSearchQuery, setFileSearchQuery] = useState("");
  const [fileSearchResults, setFileSearchResults] = useState<FileSearchResult[]>([]);
  const [isSearchingFiles, setIsSearchingFiles] = useState(false);
  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
  const [isActivityExpanded, setIsActivityExpanded] = useState(false);
  const [sessionActivity, setSessionActivity] = useState<
    Record<number, { editingNowPath: string | null; touchedFiles: { path: string; ts: number }[] }>
  >({});
  const workspaceLayoutRef = useRef<HTMLElement | null>(null);
  const projectTreeRef = useRef<TreeApi<ProjectTreeNode> | null>(null);
  const fileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const openingTabIdsRef = useRef<Set<string>>(new Set());
  const autosaveTimeoutsRef = useRef<Record<string, number>>({});
  const lastWorkspaceRefreshAtRef = useRef<number>(0);

  const activeTab = useMemo(
    () => openTabs.find((tab) => tab.id === activeTabId) ?? null,
    [openTabs, activeTabId],
  );
  const isLiveCockpitOpen = useMemo(
    () => openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID),
    [openTabs],
  );

  const groupedEpics = useMemo(() => {
    const epics = workspace?.epics ?? [];
    const visibleTaskCount = (epic: EpicSummary) => filterVisibleTasks(epic.tasks, hideDone).length;

    const ongoing = [...epics.filter(isOngoingEpic)]
      .filter((epic) => !hideDone || visibleTaskCount(epic) > 0)
      .sort((left, right) => computeEpicProgressPercent(left.tasks) - computeEpicProgressPercent(right.tasks));
    const initiatives = epics.filter((epic) => !isOngoingEpic(epic));
    const activeInitiatives = initiatives
      .filter((epic) => !isCompletedEpic(epic))
      .filter((epic) => !hideDone || visibleTaskCount(epic) > 0);
    const completedInitiatives = initiatives.filter(isCompletedEpic);

    return {
      ongoing,
      activeInitiatives,
      completedInitiatives: hideDone ? [] : completedInitiatives,
    };
  }, [workspace, hideDone]);

  const selectedTask = useMemo(
    () => (workspace && selectedTaskPath ? findTaskForPath(workspace, selectedTaskPath)?.task ?? null : null),
    [workspace, selectedTaskPath],
  );

  const highlightedTaskPath = browsedTaskPath ?? selectedTaskPath;

  const rootEntries = workspace ? directoryEntries[workspace.root] ?? [] : [];
  const projectTreeData = useMemo(
    () => buildProjectTree(rootEntries, directoryEntries),
    [rootEntries, directoryEntries],
  );

  const projectSelection = useMemo(() => {
    const activeProjectTab = openTabs.find((tab) => tab.id === activeTabId && tab.source === "project");
    return activeProjectTab?.path ?? null;
  }, [openTabs, activeTabId]);

  const gitContextPath = useMemo(() => {
    if (activeTab?.source === "project") {
      return activeTab.path;
    }
    return workspace?.root ?? null;
  }, [activeTab, workspace]);

  const groupedGitFiles = useMemo(() => {
    const files = gitStatus?.files ?? [];
    return {
      changed: files.filter((file) => !isNewGitStatus(file.status)),
      added: files.filter((file) => isNewGitStatus(file.status)),
    };
  }, [gitStatus]);

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  useEffect(() => {
    void restoreWindowBounds();
    void loadWorkspaceFromCurrentDirectory();
  }, []);

  useEffect(() => {
    const maybeRefreshWorkspace = () => {
      const now = Date.now();
      if (now - lastWorkspaceRefreshAtRef.current < 1500) {
        return;
      }
      lastWorkspaceRefreshAtRef.current = now;
      void refreshWorkspaceSummary();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        maybeRefreshWorkspace();
      }
    };

    window.addEventListener("focus", maybeRefreshWorkspace);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("focus", maybeRefreshWorkspace);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [selectedEpicId, selectedTaskPath, browsedTaskPath, expandedPaths]);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    let isDisposed = false;
    let resizeTimeout: number | null = null;
    let persistInterval: number | null = null;

    let lastPersistedSerialized: string | null = null;
    const persistBounds = async (reason: string) => {
      if (isDisposed) return;
      try {
        const [isMaximized, isFullscreen, position, size, scaleFactor] = await Promise.all([
          appWindow.isMaximized(),
          appWindow.isFullscreen(),
          appWindow.outerPosition(),
          appWindow.outerSize(),
          appWindow.scaleFactor(),
        ]);
        const payload = { x: position.x, y: position.y, width: size.width, height: size.height, isMaximized, isFullscreen };
        const serialized = JSON.stringify(payload);
        localStorage.setItem(WINDOW_BOUNDS_STORAGE_KEY, serialized);
        if (serialized !== lastPersistedSerialized) {
          lastPersistedSerialized = serialized;
          // [T010-wb-diag] capture log — remove after Phase 1 diagnosis
          const diagLine = `[T010-wb:persist] ${reason} ${JSON.stringify({ ...payload, scaleFactor, screen: { availW: window.screen.availWidth, availH: window.screen.availHeight, w: window.screen.width, h: window.screen.height } })}`;
          // eslint-disable-next-line no-console
          console.log(diagLine);
          void invoke("record_window_diag", { line: diagLine }).catch(() => {});
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn("[T010-wb:persist:error]", reason, err);
        void invoke("record_window_diag", { line: `[T010-wb:persist:error] ${reason} ${String(err)}` }).catch(() => {});
      }
    };

    const schedulePersist = (reason: string) => {
      if (resizeTimeout !== null) window.clearTimeout(resizeTimeout);
      resizeTimeout = window.setTimeout(() => void persistBounds(reason), 60);
    };

    const setup = async () => {
      const [unlistenMoved, unlistenResized] = await Promise.all([
        appWindow.onMoved(() => schedulePersist("onMoved")),
        appWindow.onResized(() => schedulePersist("onResized")),
      ]);
      persistInterval = window.setInterval(() => void persistBounds("interval"), 800);
      return () => {
        isDisposed = true;
        if (resizeTimeout !== null) window.clearTimeout(resizeTimeout);
        if (persistInterval !== null) window.clearInterval(persistInterval);
        void persistBounds("teardown");
        unlistenMoved();
        unlistenResized();
      };
    };

    let cleanup: (() => void) | null = null;
    void setup().then((value) => { cleanup = value; });
    return () => {
      cleanup?.();
      isDisposed = true;
      if (resizeTimeout !== null) window.clearTimeout(resizeTimeout);
      if (persistInterval !== null) window.clearInterval(persistInterval);
    };
  }, []);

  useEffect(() => {
    if (!workspace || !gitContextPath) return;
    void loadGitStatus(gitContextPath);
  }, [workspace, gitContextPath]);

  useEffect(() => { setIsWhatsLeftExpanded(false); }, [activeTabId]);

  useEffect(() => {
    const query = fileSearchQuery.trim();
    if (!workspace || sidebarView !== "project" || !isFileSearchVisible || !query) {
      setFileSearchResults([]);
      setIsSearchingFiles(false);
      return;
    }

    let cancelled = false;
    const timeoutId = window.setTimeout(() => {
      setIsSearchingFiles(true);
      void invoke<FileSearchResult[]>("search_workspace_files", { query, limit: 120 })
        .then((results) => { if (!cancelled) { setFileSearchResults(results); setWorkspaceError(null); } })
        .catch((error) => { if (!cancelled) { setWorkspaceError(`Failed to search files: ${error instanceof Error ? error.message : String(error)}`); setFileSearchResults([]); } })
        .finally(() => { if (!cancelled) setIsSearchingFiles(false); });
    }, 160);

    return () => { cancelled = true; window.clearTimeout(timeoutId); };
  }, [workspace, sidebarView, isFileSearchVisible, fileSearchQuery]);

  useEffect(() => {
    if (!isFileSearchVisible) return;
    fileSearchInputRef.current?.focus();
  }, [isFileSearchVisible]);

  useEffect(() => {
    const unlistenPromise = listen<HarnessGuiEvent>("harness-activity", (event) => {
      void handleHarnessEvent(event.payload);
    });
    return () => { void unlistenPromise.then((unlisten) => unlisten()); };
  }, [workspace, followHarness, openTabs, activeTabId, activeTerminalSessionId, liveTerminalSessionId, terminalSessionTaskPaths]);

  useEffect(() => { localStorage.setItem(SIDEBAR_VIEW_STORAGE_KEY, sidebarView); }, [sidebarView]);
  useEffect(() => { localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth)); }, [sidebarWidth]);
  useEffect(() => { localStorage.setItem(TERMINAL_HEIGHT_STORAGE_KEY, String(terminalHeight)); }, [terminalHeight]);
  useEffect(() => { localStorage.setItem(FOLLOW_HARNESS_STORAGE_KEY, String(followHarness)); }, [followHarness]);
  useEffect(() => { localStorage.setItem(HIDE_DONE_STORAGE_KEY, String(hideDone)); }, [hideDone]);

  useEffect(() => {
    const liveTabIds = new Set(openTabs.map((tab) => tab.id));
    Object.entries(autosaveTimeoutsRef.current).forEach(([tabId, timeoutId]) => {
      if (!liveTabIds.has(tabId)) { window.clearTimeout(timeoutId); delete autosaveTimeoutsRef.current[tabId]; }
    });
    openTabs.forEach((tab) => {
      if (tab.isReadOnly || tab.isImage || !tab.isDirty) {
        if (autosaveTimeoutsRef.current[tab.id]) { window.clearTimeout(autosaveTimeoutsRef.current[tab.id]); delete autosaveTimeoutsRef.current[tab.id]; }
        return;
      }
      if (autosaveTimeoutsRef.current[tab.id]) window.clearTimeout(autosaveTimeoutsRef.current[tab.id]);
      autosaveTimeoutsRef.current[tab.id] = window.setTimeout(() => {
        delete autosaveTimeoutsRef.current[tab.id];
        void saveTabContent(tab.id, tab.path, tab.content);
      }, 350);
    });
  }, [openTabs]);

  useEffect(() => {
    return () => {
      Object.values(autosaveTimeoutsRef.current).forEach((timeoutId) => window.clearTimeout(timeoutId));
      autosaveTimeoutsRef.current = {};
    };
  }, []);

  useEffect(() => {
    if (!selectedDiffPath) { setMarkdownDiff(null); setMarkdownDiffNotice(null); return; }
    void loadDiff(selectedDiffPath);
  }, [selectedDiffPath, openTabs, gitStatus]);

  // ---------------------------------------------------------------------------
  // Window / layout
  // ---------------------------------------------------------------------------

  async function restoreWindowBounds() {
    try {
      const stored = localStorage.getItem(WINDOW_BOUNDS_STORAGE_KEY);
      // eslint-disable-next-line no-console
      console.log("[T010-wb:restore:read]", { stored, mountedAt: performance.now() });
      if (!stored) return;
      const bounds = JSON.parse(stored) as { x: number; y: number; width: number; height: number; isMaximized: boolean; isFullscreen: boolean };
      const appWindow = getCurrentWindow();
      const before = await Promise.all([
        appWindow.isMaximized(),
        appWindow.isFullscreen(),
        appWindow.outerSize(),
        appWindow.outerPosition(),
      ]);
      // eslint-disable-next-line no-console
      console.log("[T010-wb:restore:before]", {
        isMaximized: before[0],
        isFullscreen: before[1],
        size: { w: before[2].width, h: before[2].height },
        pos: { x: before[3].x, y: before[3].y },
      });
      if (bounds.isMaximized) {
        await appWindow.maximize();
        // eslint-disable-next-line no-console
        console.log("[T010-wb:restore:apply]", "maximize");
      } else if (bounds.isFullscreen) {
        await appWindow.setFullscreen(true);
        // eslint-disable-next-line no-console
        console.log("[T010-wb:restore:apply]", "setFullscreen");
      } else {
        await Promise.all([
          appWindow.setPosition(new PhysicalPosition(bounds.x, bounds.y)),
          appWindow.setSize(new PhysicalSize(bounds.width, bounds.height)),
        ]);
        // eslint-disable-next-line no-console
        console.log("[T010-wb:restore:apply]", "setPosition+setSize", bounds);
      }
      // Sample again 250ms after apply to see what actually stuck.
      window.setTimeout(async () => {
        try {
          const after = await Promise.all([
            appWindow.isMaximized(),
            appWindow.isFullscreen(),
            appWindow.outerSize(),
            appWindow.outerPosition(),
          ]);
          // eslint-disable-next-line no-console
          console.log("[T010-wb:restore:after-250ms]", {
            isMaximized: after[0],
            isFullscreen: after[1],
            size: { w: after[2].width, h: after[2].height },
            pos: { x: after[3].x, y: after[3].y },
          });
        } catch {
          // non-fatal
        }
      }, 250);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn("[T010-wb:restore:error]", err);
    }
  }

  function withGlobalDrag(cursor: string, handleMove: (event: MouseEvent) => void, handleEnd?: () => void) {
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = cursor;
    document.body.style.userSelect = "none";
    const onMouseMove = (event: MouseEvent) => handleMove(event);
    const onMouseUp = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      handleEnd?.();
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  function startSidebarResize(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const layout = workspaceLayoutRef.current;
    if (!layout) return;
    const layoutRect = layout.getBoundingClientRect();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const maxWidth = Math.max(280, Math.min(520, layoutRect.width - 360));
    withGlobalDrag("col-resize", (moveEvent) => {
      setSidebarWidth(clamp(startWidth + (moveEvent.clientX - startX), 240, maxWidth));
    });
  }

  function startTerminalResize(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const layout = workspaceLayoutRef.current;
    if (!layout) return;
    const layoutRect = layout.getBoundingClientRect();
    const startY = event.clientY;
    const startHeight = terminalHeight;
    const maxHeight = Math.max(220, Math.min(layoutRect.height - 220, Math.floor(layoutRect.height * 0.7)));
    withGlobalDrag("row-resize", (moveEvent) => {
      setTerminalHeight(clamp(startHeight - (moveEvent.clientY - startY), 180, maxHeight));
    });
  }

  // ---------------------------------------------------------------------------
  // Workspace + file tree
  // ---------------------------------------------------------------------------

  async function scanWorkspaceSummary() {
    return invoke<WorkspaceSummary>("scan_current_workspace");
  }

  async function loadWorkspaceFromCurrentDirectory() {
    setWorkspaceError(null);
    try {
      const summary = await scanWorkspaceSummary();
      setWorkspace(summary);
      setDirectoryEntries({});
      setExpandedPaths([]);
      setOpenTabs([]);
      setActiveTabId(null);
      localStorage.removeItem("repohub-gui.selected-epic-id");
      localStorage.removeItem("repohub-gui.selected-task-path");
      setSelectedEpicId(null);
      setSelectedTaskPath(null);
      setBrowsedTaskPath(null);
      await ensureDirectoryLoaded(summary.root);
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : String(error));
    }
  }

  async function refreshWorkspaceSummary() {
    setWorkspaceError(null);
    try {
      const summary = await scanWorkspaceSummary();
      setWorkspace(summary);
      setSelectedEpicId((current) => {
        if (current && summary.epics.some((epic) => epic.id === current)) return current;
        return null;
      });
      setSelectedTaskPath((current) => {
        if (current && findTaskForPath(summary, current)) return current;
        return null;
      });
      setBrowsedTaskPath((current) => {
        if (current && findTaskForPath(summary, current)) return current;
        return null;
      });
      return summary;
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  async function ensureDirectoryLoaded(path: string, forceRefresh = false) {
    if (!forceRefresh && (directoryEntries[path] || loadingDirectories.includes(path))) return;
    setLoadingDirectories((current) => [...current, path]);
    try {
      const entries = await invoke<FileTreeEntry[]>("read_workspace_directory", { path });
      setDirectoryEntries((current) => ({ ...current, [path]: entries }));
    } catch (error) {
      setWorkspaceError(`Failed to read directory ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setLoadingDirectories((current) => current.filter((item) => item !== path));
    }
  }

  async function refreshProjectTree() {
    if (!workspace) return;
    const refreshPaths = [workspace.root, ...expandedPaths.filter((path) => path !== workspace.root)];
    for (const path of refreshPaths) {
      await ensureDirectoryLoaded(path, true);
    }
  }

  async function toggleDirectory(path: string) {
    const isExpanded = expandedPaths.includes(path);
    if (isExpanded) { setExpandedPaths((current) => current.filter((item) => item !== path)); return; }
    await ensureDirectoryLoaded(path);
    setExpandedPaths((current) => [...current, path]);
  }

  async function revealFileInProjectBrowser(filePath: string) {
    if (!workspace) return;
    setSidebarView("project");
    const ancestorPaths = buildAncestorPaths(workspace.root, filePath);
    for (const ancestorPath of ancestorPaths.slice(0, -1)) {
      await ensureDirectoryLoaded(ancestorPath);
    }
    setExpandedPaths((current) => {
      const next = new Set(current);
      ancestorPaths.slice(1).forEach((path) => next.add(path));
      return [...next];
    });
    ancestorPaths.slice(1, -1).forEach((path) => { projectTreeRef.current?.open(path); });
    projectTreeRef.current?.select(filePath, { focus: false });
  }

  async function revealTaskPathInProjectBrowser(taskPath: string | null) {
    if (taskPath) await revealFileInProjectBrowser(taskPath);
  }

  function createDirectoryInProjectTree(parentPath: string) {
    setCreateEntryRequest({ parentPath, kind: "directory", value: "" });
  }

  function createFileInProjectTree(parentPath: string, extension: "md" | "txt") {
    setCreateEntryRequest({ parentPath, kind: extension, value: extension === "md" ? "notes.md" : "notes.txt" });
  }

  async function submitCreateEntryRequest() {
    if (!createEntryRequest) return;
    const { parentPath, kind, value } = createEntryRequest;
    const trimmedValue = value.trim();
    if (!trimmedValue) { setWorkspaceError(`Please enter a ${kind === "directory" ? "folder" : `.${kind} file`} name.`); return; }
    try {
      if (kind === "directory") {
        const createdPath = await invoke<string>("create_workspace_directory", { parentPath, name: trimmedValue });
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) => (current.includes(parentPath) ? current : [...current, parentPath]));
        projectTreeRef.current?.open(parentPath);
        projectTreeRef.current?.select(createdPath, { focus: false });
      } else {
        const normalizedName = normalizeNewFileName(trimmedValue, kind);
        if (!normalizedName) { setWorkspaceError(`Please enter a .${kind} file name.`); return; }
        const createdPath = await invoke<string>("create_workspace_file", { parentPath, name: normalizedName, content: "" });
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) => (current.includes(parentPath) ? current : [...current, parentPath]));
        projectTreeRef.current?.open(parentPath);
        await openFile(createdPath, "project");
      }
      setWorkspaceError(null);
      setCreateEntryRequest(null);
    } catch (error) {
      setWorkspaceError(
        kind === "directory"
          ? `Failed to create folder in ${parentPath}: ${error instanceof Error ? error.message : String(error)}`
          : `Failed to create .${kind} file in ${parentPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async function submitDeleteEntryRequest() {
    if (!deleteEntryRequest) return;
    const { parentPath, targetPath, kind } = deleteEntryRequest;
    try {
      await invoke("delete_workspace_entry", { path: targetPath });
      await ensureDirectoryLoaded(parentPath, true);
      setOpenTabs((current) => {
        const nextTabs = current.filter((tab) => tab.path !== targetPath && !tab.path.startsWith(`${targetPath}/`));
        if (activeTabId && !nextTabs.some((tab) => tab.id === activeTabId)) {
          setActiveTabId(nextTabs[nextTabs.length - 1]?.id ?? null);
        }
        return nextTabs;
      });
      if (selectedDiffPath === targetPath || (selectedDiffPath?.startsWith(`${targetPath}/`) ?? false)) {
        setSelectedDiffPath(null);
      }
      setWorkspaceError(null);
      setDeleteEntryRequest(null);
    } catch (error) {
      setWorkspaceError(`Failed to delete ${kind === "directory" ? "folder" : "file"} ${targetPath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // File / tab operations
  // ---------------------------------------------------------------------------

  async function openFile(path: string, source: "project" | "task-artifact" | "task-cockpit" = "project") {
    const isImage = isImagePath(path);
    const isTextLike = isTextPreviewPath(path);
    if (!isImage && !isTextLike) {
      try {
        await invoke("open_workspace_path_in_default_app", { path });
        setWorkspaceError(null);
      } catch (error) {
        setWorkspaceError(`Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }

    const tabId = buildTabId(path, source);
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    if (existingTab) {
      setActiveTabId(tabId);
      if (existingTab.isMarkdown && existingTab.isReadOnly) setMarkdownMode("preview");
      return;
    }
    if (openingTabIdsRef.current.has(tabId)) { setActiveTabId(tabId); return; }
    openingTabIdsRef.current.add(tabId);

    try {
      const content = isImage ? "" : await invoke<string>("read_workspace_file", { path });
      const name = path.split("/").pop() ?? path;
      const tab: OpenTab = {
        id: tabId, path, name, content, savedContent: content, isDirty: false,
        language: inferLanguage(path),
        isMarkdown: path.toLowerCase().endsWith(".md"),
        isImage, imageUrl: isImage ? await invoke<string>("read_workspace_asset_data_url", { path }) : null,
        source, isReadOnly: isImage,
      };
      setOpenTabs((current) => (current.some((item) => item.id === tabId) ? current : [...current, tab]));
      setActiveTabId(tabId);
      setWorkspaceError(null);
      if (tab.isMarkdown) setMarkdownMode("preview");
    } catch (error) {
      setWorkspaceError(`Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      openingTabIdsRef.current.delete(tabId);
    }
  }

  async function openTaskArtifactForTask(task: TaskSummary, fileName: string) {
    if (fileName === "checklist.md") { await openFile(joinPath(task.path, fileName), "task-artifact"); return; }
    const versionFolder = task.latestVersion;
    if (!versionFolder) return;
    await openFile(joinPath(joinPath(task.path, versionFolder), fileName), "task-artifact");
  }

  async function openTaskCockpitForTask(task: TaskSummary | null, shouldActivate = true) {
    const tabId = LIVE_COCKPIT_TAB_ID;
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    if (openingTabIdsRef.current.has(tabId)) { if (shouldActivate) setActiveTabId(tabId); return; }
    openingTabIdsRef.current.add(tabId);
    try {
      const checklistPath = task ? joinPath(task.path, "checklist.md") : null;
      const checklistContent = checklistPath ? await invoke<string>("read_workspace_file", { path: checklistPath }).catch(() => "") : "";
      const tracePath = task?.latestVersion ? joinPath(joinPath(task.path, task.latestVersion), "trace.md") : null;
      const traceContent = tracePath ? await invoke<string>("read_workspace_file", { path: tracePath }).catch(() => null) : null;
      const tab: OpenTab = {
        id: tabId, path: task?.path ?? LIVE_COCKPIT_TAB_ID, name: "Cockpit",
        content: "", savedContent: "", isDirty: false, language: "markdown",
        isMarkdown: true, isImage: false, imageUrl: null, source: "task-cockpit", isReadOnly: true,
        cockpitTaskPath: task?.path ?? undefined,
        cockpitChecklistPath: checklistPath ?? undefined,
        cockpitChecklistContent: checklistContent,
        cockpitTracePath: tracePath,
        cockpitTraceContent: traceContent,
      };
      setOpenTabs((current) => [...current.filter((item) => item.id !== tabId), tab]);
      if (shouldActivate || existingTab) setActiveTabId(tabId);
      setMarkdownMode("preview");
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to open live cockpit${task ? ` for ${task.id}` : ""}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      openingTabIdsRef.current.delete(tabId);
    }
  }

  async function openTaskCockpit() {
    await openTaskCockpitForTask(selectedTask, true);
  }

  function closeTab(tabId: string) {
    setOpenTabs((current) => {
      const nextTabs = current.filter((tab) => tab.id !== tabId);
      if (activeTabId === tabId) setActiveTabId(nextTabs[nextTabs.length - 1]?.id ?? null);
      return nextTabs;
    });
  }

  async function handleMarkdownLinkClick(tab: OpenTab, href: string | undefined) {
    if (!href) return;
    if (isExternalUrl(href)) {
      try { await openUrl(href); setWorkspaceError(null); }
      catch (error) { setWorkspaceError(`Failed to open URL ${href}: ${error instanceof Error ? error.message : String(error)}`); }
      return;
    }
    const resolvedPath = resolveMarkdownPath(tab.path, href);
    if (!resolvedPath || resolvedPath.startsWith("#")) return;
    try { await openFile(resolvedPath, tab.source as "project" | "task-artifact" | "task-cockpit"); setWorkspaceError(null); }
    catch (error) { setWorkspaceError(`Failed to open link ${href}: ${error instanceof Error ? error.message : String(error)}`); }
  }

  function handleEditorChange(value: string | undefined) {
    if (!activeTab || activeTab.isReadOnly) return;
    const nextContent = value ?? "";
    setOpenTabs((current) =>
      current.map((tab) =>
        tab.id === activeTab.id ? { ...tab, content: nextContent, isDirty: nextContent !== tab.savedContent } : tab,
      ),
    );
  }

  async function saveTabContent(tabId: string, path: string, content: string) {
    try {
      await invoke("write_workspace_file", { path, content });
      setOpenTabs((current) =>
        current.map((tab) =>
          tab.id === tabId ? { ...tab, savedContent: content, isDirty: tab.content !== content } : tab,
        ),
      );
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to save file ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Git / diff
  // ---------------------------------------------------------------------------

  async function loadGitStatus(path: string) {
    setIsLoadingGitStatus(true);
    try {
      const nextStatus = await invoke<GitRepoStatus | null>("list_git_changes", { path });
      setGitStatus(nextStatus);
      setSelectedDiffPath((current) => {
        if (current && nextStatus?.files.some((file) => file.path === current)) return current;
        return nextStatus?.files[0]?.path ?? null;
      });
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to inspect git changes: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsLoadingGitStatus(false);
    }
  }

  async function loadDiff(path: string) {
    setIsLoadingDiff(true);
    try {
      const original = (await invoke<string | null>("read_git_head_file", { path })) ?? "";
      const openProjectTab = openTabs.find((tab) => tab.path === path && tab.source === "project");
      let modified = openProjectTab?.savedContent ?? "";
      if (!openProjectTab) {
        try { modified = await invoke<string>("read_workspace_file", { path }); } catch { modified = ""; }
      }
      const isDirty = openProjectTab?.isDirty ?? false;
      setMarkdownDiff({ original, modified });
      setMarkdownDiffNotice(isDirty ? "Unsaved editor changes are not included in this diff yet." : null);
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsLoadingDiff(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Harness bridge + terminal session sync
  // ---------------------------------------------------------------------------

  async function syncTaskSelectionForTerminalSession(
    sessionId: number | null,
    workspaceSnapshot?: WorkspaceSummary | null,
    rememberedTaskPathOverride?: string | null,
  ) {
    if (sessionId === null) {
      setSelectedTaskPath(null);
      setBrowsedTaskPath(null);
      if (openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID)) {
        await openTaskCockpitForTask(null, activeTabId === LIVE_COCKPIT_TAB_ID);
      }
      return;
    }

    const rememberedTaskPath = rememberedTaskPathOverride ?? terminalSessionTaskPaths[sessionId] ?? null;
    if (!rememberedTaskPath) {
      setSelectedTaskPath(null);
      setBrowsedTaskPath(null);
      if (openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID)) {
        await openTaskCockpitForTask(null, activeTabId === LIVE_COCKPIT_TAB_ID);
      }
      return;
    }

    let nextWorkspace = workspaceSnapshot ?? workspace;
    if (!nextWorkspace) {
      nextWorkspace = await refreshWorkspaceSummary();
      if (!nextWorkspace) return;
    }

    const taskMatch = findTaskForPath(nextWorkspace, rememberedTaskPath);
    if (!taskMatch) { setSelectedTaskPath(null); setBrowsedTaskPath(null); return; }

    setSelectedEpicId(taskMatch.epic.id);
    setSelectedTaskPath(taskMatch.task.path);
    setBrowsedTaskPath(taskMatch.task.path);
    setSidebarView("tasks");

    if (openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID)) {
      await openTaskCockpitForTask(taskMatch.task, activeTabId === LIVE_COCKPIT_TAB_ID);
    }
  }

  async function rememberTerminalSessionTask(sessionId: number, taskPath: string | null, workspaceSnapshot?: WorkspaceSummary | null, syncSelection = true) {
    setTerminalSessionTaskPaths((current) => {
      if (current[sessionId] === taskPath) return current;
      return { ...current, [sessionId]: taskPath };
    });
    if (syncSelection && liveTerminalSessionId === sessionId) {
      await syncTaskSelectionForTerminalSession(sessionId, workspaceSnapshot, taskPath);
    }
  }

  async function refreshActiveTab() {
    if (!activeTab) return;
    if (activeTab.source === "task-cockpit") {
      const cockpitTask = activeTab.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null : null;
      await openTaskCockpitForTask(cockpitTask, true);
      await refreshWorkspaceSummary();
      return;
    }
    if (activeTab.isMarkdown) {
      try {
        const content = await invoke<string>("read_workspace_file", { path: activeTab.path });
        setOpenTabs((current) => current.map((tab) => tab.id === activeTab.id ? { ...tab, content, savedContent: content } : tab));
        setWorkspaceError(null);
      } catch (error) {
        setWorkspaceError(`Failed to refresh ${activeTab.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  async function refreshTouchedFiles(filePaths: string[]) {
    const touchedSet = new Set(filePaths);
    const touchedOpenTabs = openTabs.filter((tab) => touchedSet.has(tab.path));
    const touchedCockpitTabs = openTabs.filter(
      (tab) =>
        tab.source === "task-cockpit" &&
        ((tab.cockpitChecklistPath && touchedSet.has(tab.cockpitChecklistPath)) || (tab.cockpitTracePath && touchedSet.has(tab.cockpitTracePath))),
    );

    const refreshed = await Promise.all(
      touchedOpenTabs.map(async (tab) => {
        if (tab.isImage) return { ...tab, imageUrl: await invoke<string>("read_workspace_asset_data_url", { path: tab.path }) };
        if (!tab.isReadOnly && tab.isDirty) return tab;
        try {
          const content = await invoke<string>("read_workspace_file", { path: tab.path });
          return { ...tab, content, savedContent: content, isDirty: false };
        } catch { return tab; }
      }),
    );

    const refreshedCockpits = await Promise.all(
      touchedCockpitTabs.map(async (tab) => {
        try {
          const checklistContent = tab.cockpitChecklistPath
            ? await invoke<string>("read_workspace_file", { path: tab.cockpitChecklistPath })
            : tab.cockpitChecklistContent ?? "";
          const traceContent = tab.cockpitTracePath
            ? await invoke<string>("read_workspace_file", { path: tab.cockpitTracePath }).catch(() => null)
            : null;
          return { ...tab, cockpitChecklistContent: checklistContent, cockpitTraceContent: traceContent };
        } catch { return tab; }
      }),
    );

    if (refreshed.length === 0 && refreshedCockpits.length === 0) return;
    const refreshedById = new Map([...refreshed, ...refreshedCockpits].map((tab) => [tab.id, tab]));
    setOpenTabs((current) => current.map((tab) => refreshedById.get(tab.id) ?? tab));
  }

  async function handleHarnessEvent(event: HarnessGuiEvent) {
    if (!followHarness) return;

    const eventSessionId = event.guiTerminalSessionId ? parseInt(event.guiTerminalSessionId, 10) : null;

    if (event.eventType === "session-ended" && eventSessionId !== null && !isNaN(eventSessionId)) {
      await rememberTerminalSessionTask(eventSessionId, null, null, eventSessionId === liveTerminalSessionId);
      setSessionActivity((current) => {
        if (!(eventSessionId in current)) return current;
        const next = { ...current };
        delete next[eventSessionId];
        return next;
      });
      return;
    }

    if (event.eventType === "file-editing" && eventSessionId !== null && !isNaN(eventSessionId)) {
      if (event.primaryPath) {
        setSessionActivity((current) => ({
          ...current,
          [eventSessionId]: {
            editingNowPath: event.primaryPath,
            touchedFiles: current[eventSessionId]?.touchedFiles ?? [],
          },
        }));
      }
      return;
    }

    if (event.eventType === "file-edited" && eventSessionId !== null && !isNaN(eventSessionId)) {
      const now = Date.now();
      setSessionActivity((current) => {
        const prev = current[eventSessionId] ?? { editingNowPath: null, touchedFiles: [] };
        const nextEditing = event.filePaths.includes(prev.editingNowPath ?? "") ? null : prev.editingNowPath;
        const incoming = event.filePaths.map((p) => ({ path: p, ts: now }));
        const merged = [...incoming, ...prev.touchedFiles.filter((f) => !event.filePaths.includes(f.path))].slice(0, 50);
        return { ...current, [eventSessionId]: { editingNowPath: nextEditing, touchedFiles: merged } };
      });
      return;
    }

    if (liveTerminalSessionId === null) return;
    if (event.guiTerminalSessionId !== String(liveTerminalSessionId)) return;

    let workspaceSnapshot = workspace;

    if (event.filePaths.length > 0) {
      await refreshTouchedFiles(event.filePaths);
      const cockpitTab = openTabs.find((tab) => tab.id === LIVE_COCKPIT_TAB_ID);
      if (cockpitTab?.cockpitChecklistPath && event.filePaths.includes(cockpitTab.cockpitChecklistPath)) {
        const refreshed = await refreshWorkspaceSummary();
        if (refreshed) workspaceSnapshot = refreshed;
      }
    }
    if (!workspaceSnapshot) {
      workspaceSnapshot = await refreshWorkspaceSummary();
      if (!workspaceSnapshot) return;
    }

    let taskMatch: ReturnType<typeof findTaskForPath> | null = null;
    if (event.taskPath) {
      taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
      if (!taskMatch) {
        workspaceSnapshot = await refreshWorkspaceSummary();
        if (workspaceSnapshot) taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
      }
    }

    if (event.taskPath) {
      await rememberTerminalSessionTask(liveTerminalSessionId, taskMatch?.task.path ?? event.taskPath, workspaceSnapshot, event.eventType === "task-activated");
    }

    if (event.eventType === "task-activated") {
      setSessionActivity((current) => ({
        ...current,
        [liveTerminalSessionId]: { editingNowPath: null, touchedFiles: [] },
      }));
      await openTaskCockpitForTask(taskMatch?.task ?? null, true);
      return;
    }

    const activeCockpitTaskPath = openTabs.find((tab) => tab.id === activeTabId && tab.source === "task-cockpit")?.cockpitTaskPath ?? null;
    if (taskMatch?.task.path && activeCockpitTaskPath === taskMatch.task.path) return;
  }

  // ---------------------------------------------------------------------------
  // Prop bundles
  // ---------------------------------------------------------------------------

  const sidebarHandlers: SidebarHandlers = {
    onToggleEpic: (epicId) => {
      if (selectedEpicId === epicId) { setSelectedEpicId(null); return; }
      setSelectedEpicId(epicId);
    },
    onOpenTask: (task) => setBrowsedTaskPath(task.path),
    onOpenTaskArtifact: (task, fileName) => void openTaskArtifactForTask(task, fileName),
    onRevealTask: (taskPath) => void revealTaskPathInProjectBrowser(taskPath),
    onOpenFile: (path, source) => openFile(path, source),
    onToggleDirectory: toggleDirectory,
    onCreateDirectory: createDirectoryInProjectTree,
    onCreateMarkdownFile: (parentPath) => createFileInProjectTree(parentPath, "md"),
    onCreateTextFile: (parentPath) => createFileInProjectTree(parentPath, "txt"),
    onDeleteEntry: (parentPath, targetPath, kind) => setDeleteEntryRequest({ parentPath, targetPath, kind }),
    onRefreshWorkspaceSummary: () => void refreshWorkspaceSummary(),
    onRefreshProjectTree: () => void refreshProjectTree(),
    onToggleCockpit: () => void openTaskCockpit(),
  };

  const editorHandlers: EditorHandlers = {
    onCloseTab: closeTab,
    onSelectTab: setActiveTabId,
    onEditorChange: handleEditorChange,
    onMarkdownLinkClick: (tab, href) => void handleMarkdownLinkClick(tab, href),
    onOpenTaskArtifact: (task, fileName) => void openTaskArtifactForTask(task, fileName),
    onRevealTask: (taskPath) => void revealTaskPathInProjectBrowser(taskPath),
    onOpenFile: (fileName, source) => openFile(fileName, source),
    onRefreshTab: () => void refreshActiveTab(),
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="app-shell">
      {workspaceError ? (
        <div className="error-banner">
          <span className="error-banner-message">{workspaceError}</span>
          <button type="button" className="error-banner-dismiss" onClick={() => setWorkspaceError(null)}>×</button>
        </div>
      ) : null}

      <main
        ref={workspaceLayoutRef}
        className="workspace-layout"
        style={{
          ["--sidebar-width" as string]: `${sidebarWidth}px`,
          ["--terminal-height" as string]: `${terminalHeight}px`,
        }}
      >
        <div className="top-layout">
          <Sidebar
            sidebarView={sidebarView}
            setSidebarView={setSidebarView}
            isLiveCockpitOpen={isLiveCockpitOpen}
            workspaceRoot={workspace?.root ?? null}
            groupedEpics={groupedEpics}
            selectedEpicId={selectedEpicId}
            highlightedTaskPath={highlightedTaskPath}
            hideDone={hideDone}
            setHideDone={setHideDone}
            gitStatus={gitStatus}
            isLoadingGitStatus={isLoadingGitStatus}
            groupedGitFiles={groupedGitFiles}
            selectedDiffPath={selectedDiffPath}
            setSelectedDiffPath={setSelectedDiffPath}
            isFileSearchVisible={isFileSearchVisible}
            setIsFileSearchVisible={setIsFileSearchVisible}
            fileSearchQuery={fileSearchQuery}
            setFileSearchQuery={setFileSearchQuery}
            fileSearchResults={fileSearchResults}
            isSearchingFiles={isSearchingFiles}
            projectTreeRef={projectTreeRef as RefObject<TreeApi<ProjectTreeNode> | null>}
            projectTreeData={projectTreeData}
            expandedPaths={expandedPaths}
            loadingDirectories={loadingDirectories}
            projectSelection={projectSelection}
            fileSearchInputRef={fileSearchInputRef as RefObject<HTMLInputElement | null>}
            handlers={sidebarHandlers}
          />

          <div
            className="panel-resizer vertical-resizer"
            onMouseDown={startSidebarResize}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
          />

          <EditorArea
            sidebarView={sidebarView}
            openTabs={openTabs}
            activeTabId={activeTabId}
            activeTab={activeTab ?? undefined}
            markdownMode={markdownMode}
            setMarkdownMode={setMarkdownMode}
            isWhatsLeftExpanded={isWhatsLeftExpanded}
            setIsWhatsLeftExpanded={setIsWhatsLeftExpanded}
            isActivityExpanded={isActivityExpanded}
            setIsActivityExpanded={setIsActivityExpanded}
            selectedDiffPath={selectedDiffPath}
            diffContent={markdownDiff}
            diffNotice={markdownDiffNotice}
            isLoadingDiff={isLoadingDiff}
            workspace={workspace}
            editingNowPath={liveTerminalSessionId !== null ? (sessionActivity[liveTerminalSessionId]?.editingNowPath ?? null) : null}
            touchedFiles={liveTerminalSessionId !== null ? (sessionActivity[liveTerminalSessionId]?.touchedFiles ?? []) : []}
            onRevealFile={(filePath) => void revealFileInProjectBrowser(filePath)}
            handlers={editorHandlers}
          />
        </div>

        <div
          className="panel-resizer horizontal-resizer"
          onMouseDown={startTerminalResize}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal"
        />

        <section className="panel bottom-panel">
          <TerminalPanel
            workspaceRoot={workspace?.root ?? null}
            activeFilePath={activeTab?.path ?? null}
            selectedTaskPath={selectedTaskPath}
            terminalHeight={terminalHeight}
            followHarness={followHarness}
            activeSessionId={activeTerminalSessionId}
            liveSessionId={liveTerminalSessionId}
            setFollowHarness={setFollowHarness}
            setActiveSessionId={setActiveTerminalSessionId}
            setLiveSessionId={setLiveTerminalSessionId}
            onSessionCreated={(sessionId) => {
              setTerminalSessionTaskPaths((current) => ({ ...current, [sessionId]: null }));
              void syncTaskSelectionForTerminalSession(sessionId, null, null);
            }}
            onSessionSelected={(sessionId) => void syncTaskSelectionForTerminalSession(sessionId)}
            onSessionClosed={(sessionId) => {
              setTerminalSessionTaskPaths((current) => {
                if (!(sessionId in current)) return current;
                const next = { ...current };
                delete next[sessionId];
                return next;
              });
              setSessionActivity((current) => {
                if (!(sessionId in current)) return current;
                const next = { ...current };
                delete next[sessionId];
                return next;
              });
            }}
          />
        </section>
      </main>

      {createEntryRequest ? (
        <div className="modal-backdrop" onClick={() => setCreateEntryRequest(null)}>
          <div
            className="modal-card"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); void submitCreateEntryRequest(); }
            }}
          >
            <div className="hero-title modal-title">
              {createEntryRequest.kind === "directory" ? "New folder" : `New .${createEntryRequest.kind} file`}
            </div>
            <input
              className="modal-input"
              autoFocus
              value={createEntryRequest.value}
              onChange={(event) => setCreateEntryRequest((current) => (current ? { ...current, value: event.target.value } : current))}
            />
            <div className="artifact-actions modal-actions">
              <button className="secondary-button compact-button" onClick={() => setCreateEntryRequest(null)}>Cancel</button>
              <button className="secondary-button compact-button active-toggle" onClick={() => void submitCreateEntryRequest()}>Create</button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteEntryRequest ? (
        <div className="modal-backdrop" onClick={() => setDeleteEntryRequest(null)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="hero-title modal-title">
              {deleteEntryRequest.kind === "directory" ? "Delete folder" : "Delete file"}
            </div>
            <p className="modal-copy">
              Delete <code>{deleteEntryRequest.targetPath.split("/").pop() ?? deleteEntryRequest.targetPath}</code>?
            </p>
            {deleteEntryRequest.kind === "directory" ? (
              <p className="modal-copy danger-copy">This removes the folder and everything inside it.</p>
            ) : null}
            <div className="artifact-actions modal-actions">
              <button className="secondary-button compact-button" onClick={() => setDeleteEntryRequest(null)}>Cancel</button>
              <button className="secondary-button compact-button danger-button" onClick={() => void submitDeleteEntryRequest()}>Delete</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default App;
