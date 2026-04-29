import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Tree, type NodeApi, type TreeApi } from "react-arborist";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "@xterm/xterm/css/xterm.css";
import "./App.css";

type SidebarView = "project" | "tasks" | "diff";
type MarkdownMode = "source" | "preview" | "split";

type WorkspaceSummary = {
  root: string;
  epics: EpicSummary[];
  repos: RepoSummary[];
};

type EpicSummary = {
  id: string;
  slug: string;
  path: string;
  statusText: string | null;
  tasks: TaskSummary[];
};

type TaskSummary = {
  id: string;
  slug: string;
  path: string;
  hasChecklist: boolean;
  latestVersion: string | null;
  statusText: string | null;
  progressText: string | null;
  progressPercent: number | null;
};

type RepoSummary = {
  name: string;
  path: string;
  isGitRepo: boolean;
};

type FileTreeEntry = {
  name: string;
  path: string;
  isDirectory: boolean;
  isFile: boolean;
};

type FileSearchResult = {
  name: string;
  path: string;
  relativePath: string;
};

type OpenSource = "project" | "task-artifact" | "task-cockpit";

type ProjectTreeNode = {
  id: string;
  name: string;
  path: string;
  isDirectory: boolean;
  isFile: boolean;
  children: ProjectTreeNode[];
};

type GitChangedFile = {
  path: string;
  repoRelativePath: string;
  status: string;
};

type GitRepoStatus = {
  repoRoot: string;
  branch: string | null;
  files: GitChangedFile[];
};

type HarnessGuiEvent = {
  version: number;
  eventType: string;
  taskPath: string | null;
  filePaths: string[];
  primaryPath: string | null;
  note: string | null;
  harnessSessionId: string | null;
  harnessSessionLabel: string | null;
  guiTerminalSessionId?: string | null;
};

type HarnessSessionCandidate = {
  id: string;
  label: string;
  lastNote: string | null;
  lastSeenAt: number;
};

type TerminalSessionInfo = {
  id: number;
  cwd: string;
  shell: string;
};

type TerminalOutputEvent = {
  sessionId: number;
  data: string;
};

type TerminalExitEvent = {
  sessionId: number;
};

type OpenTab = {
  id: string;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  isDirty: boolean;
  language: string;
  isMarkdown: boolean;
  isImage: boolean;
  imageUrl: string | null;
  source: OpenSource;
  isReadOnly: boolean;
  cockpitTaskPath?: string;
  cockpitChecklistPath?: string;
  cockpitChecklistContent?: string;
  cockpitTracePath?: string | null;
  cockpitTraceContent?: string | null;
};

type CreateEntryRequest = {
  parentPath: string;
  kind: "directory" | "md" | "txt";
  value: string;
};

type DeleteEntryRequest = {
  parentPath: string;
  targetPath: string;
  kind: "file" | "directory";
};

const SIDEBAR_VIEW_STORAGE_KEY = "repohub-gui.sidebar-view";
const SELECTED_EPIC_STORAGE_KEY = "repohub-gui.selected-epic-id";
const SELECTED_TASK_STORAGE_KEY = "repohub-gui.selected-task-path";
const SIDEBAR_WIDTH_STORAGE_KEY = "repohub-gui.sidebar-width";
const TERMINAL_HEIGHT_STORAGE_KEY = "repohub-gui.terminal-height";
const FOLLOW_HARNESS_STORAGE_KEY = "repohub-gui.follow-harness";
const WINDOW_BOUNDS_STORAGE_KEY = "repohub-gui.window-bounds";
const HIDE_DONE_STORAGE_KEY = "repohub-gui.hide-done";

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
  const [recentHarnessSessions, setRecentHarnessSessions] = useState<HarnessSessionCandidate[]>([]);
  const [activeTerminalSessionId, setActiveTerminalSessionId] = useState<number | null>(null);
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
  const workspaceLayoutRef = useRef<HTMLElement | null>(null);
  const projectTreeRef = useRef<TreeApi<ProjectTreeNode> | null>(null);
  const fileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const recentHarnessSessionsRef = useRef<HarnessSessionCandidate[]>([]);
  const openingTabIdsRef = useRef<Set<string>>(new Set());
  const autosaveTimeoutsRef = useRef<Record<string, number>>({});
  const lastWorkspaceRefreshAtRef = useRef<number>(0);

  const activeTab = useMemo(
    () => openTabs.find((tab) => tab.id === activeTabId) ?? null,
    [openTabs, activeTabId],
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

  const currentTaskMatch = useMemo(
    () => (workspace && selectedTaskPath ? findTaskForPath(workspace, selectedTaskPath) : null),
    [workspace, selectedTaskPath],
  );

  const selectedTask = currentTaskMatch?.task ?? null;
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

    const persistBounds = async () => {
      if (isDisposed) {
        return;
      }

      try {
        const [isMaximized, isFullscreen, position, size] = await Promise.all([
          appWindow.isMaximized(),
          appWindow.isFullscreen(),
          appWindow.outerPosition(),
          appWindow.outerSize(),
        ]);

        localStorage.setItem(
          WINDOW_BOUNDS_STORAGE_KEY,
          JSON.stringify({
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
            isMaximized,
            isFullscreen,
          }),
        );
      } catch {
        // ignore non-fatal window persistence failures
      }
    };

    const schedulePersist = () => {
      if (resizeTimeout !== null) {
        window.clearTimeout(resizeTimeout);
      }
      resizeTimeout = window.setTimeout(() => {
        void persistBounds();
      }, 60);
    };

    const setup = async () => {
      const [unlistenMoved, unlistenResized] = await Promise.all([
        appWindow.onMoved(() => schedulePersist()),
        appWindow.onResized(() => schedulePersist()),
      ]);

      persistInterval = window.setInterval(() => {
        void persistBounds();
      }, 800);

      return () => {
        isDisposed = true;
        if (resizeTimeout !== null) {
          window.clearTimeout(resizeTimeout);
        }
        if (persistInterval !== null) {
          window.clearInterval(persistInterval);
        }
        void persistBounds();
        unlistenMoved();
        unlistenResized();
      };
    };

    let cleanup: (() => void) | null = null;
    void setup().then((value) => {
      cleanup = value;
    });

    return () => {
      cleanup?.();
      isDisposed = true;
      if (resizeTimeout !== null) {
        window.clearTimeout(resizeTimeout);
      }
      if (persistInterval !== null) {
        window.clearInterval(persistInterval);
      }
    };
  }, []);

  useEffect(() => {
    if (!workspace || !gitContextPath) {
      return;
    }

    void loadGitStatus(gitContextPath);
  }, [workspace, gitContextPath]);

  useEffect(() => {
    setIsWhatsLeftExpanded(false);
  }, [activeTabId]);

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
        .then((results) => {
          if (!cancelled) {
            setFileSearchResults(results);
            setWorkspaceError(null);
          }
        })
        .catch((error) => {
          if (!cancelled) {
            const message = error instanceof Error ? error.message : String(error);
            setWorkspaceError(`Failed to search files: ${message}`);
            setFileSearchResults([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsSearchingFiles(false);
          }
        });
    }, 160);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [workspace, sidebarView, isFileSearchVisible, fileSearchQuery]);

  useEffect(() => {
    if (!isFileSearchVisible) {
      return;
    }

    fileSearchInputRef.current?.focus();
  }, [isFileSearchVisible]);

  useEffect(() => {
    recentHarnessSessionsRef.current = recentHarnessSessions;
  }, [recentHarnessSessions]);

  useEffect(() => {
    const unlistenPromise = listen<HarnessGuiEvent>("harness-activity", (event) => {
      void handleHarnessEvent(event.payload);
    });

    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [workspace, followHarness, openTabs, activeTerminalSessionId]);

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

      const { epicId, browsedTaskPath } = resolveInitialTaskSelection(summary);

      setSelectedEpicId(epicId);
      setSelectedTaskPath(null);
      setBrowsedTaskPath(browsedTaskPath);
      await ensureDirectoryLoaded(summary.root);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(message);
    }
  }

  async function refreshWorkspaceSummary() {
    setWorkspaceError(null);

    try {
      const summary = await scanWorkspaceSummary();
      setWorkspace(summary);

      setSelectedEpicId((current) => {
        if (current && summary.epics.some((epic) => epic.id === current)) {
          return current;
        }

        return resolveInitialTaskSelection(summary).epicId;
      });

      setSelectedTaskPath((current) => {
        if (current && findTaskForPath(summary, current)) {
          return current;
        }

        return null;
      });

      setBrowsedTaskPath((current) => {
        if (current && findTaskForPath(summary, current)) {
          return current;
        }

        return resolveInitialTaskSelection(summary).browsedTaskPath;
      });

      return summary;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(message);
      return null;
    }
  }

  async function ensureDirectoryLoaded(path: string, forceRefresh = false) {
    if (!forceRefresh && (directoryEntries[path] || loadingDirectories.includes(path))) {
      return;
    }

    setLoadingDirectories((current) => [...current, path]);

    try {
      const entries = await invoke<FileTreeEntry[]>("read_workspace_directory", { path });
      setDirectoryEntries((current) => ({
        ...current,
        [path]: entries,
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`Failed to read directory ${path}: ${message}`);
    } finally {
      setLoadingDirectories((current) => current.filter((item) => item !== path));
    }
  }

  async function refreshProjectTree() {
    if (!workspace) {
      return;
    }

    const refreshPaths = [workspace.root, ...expandedPaths.filter((path) => path !== workspace.root)];
    for (const path of refreshPaths) {
      await ensureDirectoryLoaded(path, true);
    }
  }

  function createDirectoryInProjectTree(parentPath: string) {
    setCreateEntryRequest({
      parentPath,
      kind: "directory",
      value: "",
    });
  }

  function createFileInProjectTree(parentPath: string, extension: "md" | "txt") {
    setCreateEntryRequest({
      parentPath,
      kind: extension,
      value: extension === "md" ? "notes.md" : "notes.txt",
    });
  }

  async function submitCreateEntryRequest() {
    if (!createEntryRequest) {
      return;
    }

    const { parentPath, kind, value } = createEntryRequest;
    const trimmedValue = value.trim();
    if (!trimmedValue) {
      setWorkspaceError(`Please enter a ${kind === "directory" ? "folder" : `.${kind} file`} name.`);
      return;
    }

    try {
      if (kind === "directory") {
        const createdPath = await invoke<string>("create_workspace_directory", {
          parentPath,
          name: trimmedValue,
        });
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) => (current.includes(parentPath) ? current : [...current, parentPath]));
        projectTreeRef.current?.open(parentPath);
        projectTreeRef.current?.select(createdPath, { focus: false });
      } else {
        const normalizedName = normalizeNewFileName(trimmedValue, kind);
        if (!normalizedName) {
          setWorkspaceError(`Please enter a .${kind} file name.`);
          return;
        }

        const createdPath = await invoke<string>("create_workspace_file", {
          parentPath,
          name: normalizedName,
          content: "",
        });
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) => (current.includes(parentPath) ? current : [...current, parentPath]));
        projectTreeRef.current?.open(parentPath);
        await openFile(createdPath, "project");
      }

      setWorkspaceError(null);
      setCreateEntryRequest(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(
        kind === "directory"
          ? `Failed to create folder in ${parentPath}: ${message}`
          : `Failed to create .${kind} file in ${parentPath}: ${message}`,
      );
    }
  }

  async function submitDeleteEntryRequest() {
    if (!deleteEntryRequest) {
      return;
    }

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
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`Failed to delete ${kind === "directory" ? "folder" : "file"} ${targetPath}: ${message}`);
    }
  }

  useEffect(() => {
    localStorage.setItem(SIDEBAR_VIEW_STORAGE_KEY, sidebarView);
  }, [sidebarView]);

  useEffect(() => {
    if (selectedEpicId) {
      localStorage.setItem(SELECTED_EPIC_STORAGE_KEY, selectedEpicId);
      return;
    }

    localStorage.removeItem(SELECTED_EPIC_STORAGE_KEY);
  }, [selectedEpicId]);

  useEffect(() => {
    if (selectedTaskPath) {
      localStorage.setItem(SELECTED_TASK_STORAGE_KEY, selectedTaskPath);
      return;
    }

    localStorage.removeItem(SELECTED_TASK_STORAGE_KEY);
  }, [selectedTaskPath]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    localStorage.setItem(TERMINAL_HEIGHT_STORAGE_KEY, String(terminalHeight));
  }, [terminalHeight]);

  useEffect(() => {
    localStorage.setItem(FOLLOW_HARNESS_STORAGE_KEY, String(followHarness));
  }, [followHarness]);

  useEffect(() => {
    localStorage.setItem(HIDE_DONE_STORAGE_KEY, String(hideDone));
  }, [hideDone]);

  function withGlobalDrag(
    cursor: string,
    handleMove: (event: MouseEvent) => void,
    handleEnd?: () => void,
  ) {
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = cursor;
    document.body.style.userSelect = "none";

    const onMouseMove = (event: MouseEvent) => {
      handleMove(event);
    };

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
    if (!layout) {
      return;
    }

    const layoutRect = layout.getBoundingClientRect();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const maxWidth = Math.max(280, Math.min(520, layoutRect.width - 360));

    withGlobalDrag("col-resize", (moveEvent) => {
      const nextWidth = clamp(startWidth + (moveEvent.clientX - startX), 240, maxWidth);
      setSidebarWidth(nextWidth);
    });
  }

  function startTerminalResize(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const layout = workspaceLayoutRef.current;
    if (!layout) {
      return;
    }

    const layoutRect = layout.getBoundingClientRect();
    const startY = event.clientY;
    const startHeight = terminalHeight;
    const maxHeight = Math.max(220, Math.min(layoutRect.height - 220, Math.floor(layoutRect.height * 0.7)));

    withGlobalDrag("row-resize", (moveEvent) => {
      const nextHeight = clamp(startHeight - (moveEvent.clientY - startY), 180, maxHeight);
      setTerminalHeight(nextHeight);
    });
  }

  async function toggleDirectory(path: string) {
    const isExpanded = expandedPaths.includes(path);
    if (isExpanded) {
      setExpandedPaths((current) => current.filter((item) => item !== path));
      return;
    }

    await ensureDirectoryLoaded(path);
    setExpandedPaths((current) => [...current, path]);
  }

  async function revealTaskPathInProjectBrowser(taskPath: string | null) {
    if (!workspace || !taskPath) {
      return;
    }

    setSidebarView("project");

    const ancestorPaths = buildAncestorPaths(workspace.root, taskPath);
    for (const ancestorPath of ancestorPaths) {
      await ensureDirectoryLoaded(ancestorPath);
    }

    setExpandedPaths((current) => {
      const next = new Set(current);
      ancestorPaths.slice(1).forEach((path) => next.add(path));
      return [...next];
    });

    ancestorPaths.slice(1, -1).forEach((path) => {
      projectTreeRef.current?.open(path);
    });
    projectTreeRef.current?.select(taskPath, { focus: false });
  }

  async function revealTaskInProjectBrowser() {
    await revealTaskPathInProjectBrowser(selectedTaskPath);
  }

  async function openFile(path: string, source: OpenSource = "project") {
    const isImage = isImagePath(path);
    const isTextLike = isTextPreviewPath(path);

    if (!isImage && !isTextLike) {
      try {
        await invoke("open_workspace_path_in_default_app", { path });
        setWorkspaceError(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setWorkspaceError(`Failed to open file ${path}: ${message}`);
      }
      return;
    }

    const tabId = buildTabId(path, source);
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    if (existingTab) {
      setActiveTabId(tabId);
      if (existingTab.isMarkdown && existingTab.isReadOnly) {
        setMarkdownMode("preview");
      }
      return;
    }

    if (openingTabIdsRef.current.has(tabId)) {
      setActiveTabId(tabId);
      return;
    }

    openingTabIdsRef.current.add(tabId);

    try {
      const content = isImage ? "" : await invoke<string>("read_workspace_file", { path });
      const name = path.split("/").pop() ?? path;
      const tab: OpenTab = {
        id: tabId,
        path,
        name,
        content,
        savedContent: content,
        isDirty: false,
        language: inferLanguage(path),
        isMarkdown: path.toLowerCase().endsWith(".md"),
        isImage,
        imageUrl: isImage ? await invoke<string>("read_workspace_asset_data_url", { path }) : null,
        source,
        isReadOnly: isImage || source === "task-artifact",
      };

      setOpenTabs((current) => (current.some((item) => item.id === tabId) ? current : [...current, tab]));
      setActiveTabId(tabId);
      setWorkspaceError(null);
      if (tab.isMarkdown) {
        setMarkdownMode("preview");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`Failed to open file ${path}: ${message}`);
    } finally {
      openingTabIdsRef.current.delete(tabId);
    }
  }

  async function openTaskArtifactForTask(task: TaskSummary, fileName: string) {
    if (fileName === "checklist.md") {
      await openFile(joinPath(task.path, fileName), "task-artifact");
      return;
    }

    const versionFolder = task.latestVersion;
    if (!versionFolder) {
      return;
    }

    await openFile(joinPath(joinPath(task.path, versionFolder), fileName), "task-artifact");
  }

  async function openTaskArtifact(fileName: string) {
    if (!selectedTask) {
      return;
    }

    await openTaskArtifactForTask(selectedTask, fileName);
  }

  async function openTaskCockpitForTask(task: TaskSummary) {
    const tabId = buildTabId(task.path, "task-cockpit");
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    if (existingTab) {
      setActiveTabId(tabId);
      setMarkdownMode("preview");
      return;
    }

    if (openingTabIdsRef.current.has(tabId)) {
      setActiveTabId(tabId);
      return;
    }

    openingTabIdsRef.current.add(tabId);

    try {
      const checklistPath = joinPath(task.path, "checklist.md");
      const checklistContent = await invoke<string>("read_workspace_file", { path: checklistPath });
      const tracePath = task.latestVersion ? joinPath(joinPath(task.path, task.latestVersion), "trace.md") : null;
      const traceContent = tracePath ? await invoke<string>("read_workspace_file", { path: tracePath }).catch(() => null) : null;

      const tab: OpenTab = {
        id: tabId,
        path: task.path,
        name: `${task.id} cockpit`,
        content: "",
        savedContent: "",
        isDirty: false,
        language: "markdown",
        isMarkdown: true,
        isImage: false,
        imageUrl: null,
        source: "task-cockpit",
        isReadOnly: true,
        cockpitTaskPath: task.path,
        cockpitChecklistPath: checklistPath,
        cockpitChecklistContent: checklistContent,
        cockpitTracePath: tracePath,
        cockpitTraceContent: traceContent,
      };

      setOpenTabs((current) => (current.some((item) => item.id === tabId) ? current : [...current, tab]));
      setActiveTabId(tabId);
      setMarkdownMode("preview");
      setWorkspaceError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`Failed to open cockpit for ${task.id}: ${message}`);
    } finally {
      openingTabIdsRef.current.delete(tabId);
    }
  }

  async function openTaskCockpit() {
    if (!selectedTask) {
      return;
    }

    await openTaskCockpitForTask(selectedTask);
  }

  async function handleMarkdownLinkClick(tab: OpenTab, href: string | undefined) {
    if (!href) {
      return;
    }

    if (isExternalUrl(href)) {
      try {
        await openUrl(href);
        setWorkspaceError(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setWorkspaceError(`Failed to open URL ${href}: ${message}`);
      }
      return;
    }

    const resolvedPath = resolveMarkdownPath(tab.path, href);
    if (!resolvedPath || resolvedPath.startsWith("#")) {
      return;
    }

    try {
      await openFile(resolvedPath, tab.source);
      setWorkspaceError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`Failed to open link ${href}: ${message}`);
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
        if (tab.isImage) {
          return {
            ...tab,
            imageUrl: await invoke<string>("read_workspace_asset_data_url", { path: tab.path }),
          };
        }

        if (!tab.isReadOnly && tab.isDirty) {
          return tab;
        }

        try {
          const content = await invoke<string>("read_workspace_file", { path: tab.path });
          return {
            ...tab,
            content,
            savedContent: content,
            isDirty: false,
          };
        } catch {
          return tab;
        }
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

          return {
            ...tab,
            cockpitChecklistContent: checklistContent,
            cockpitTraceContent: traceContent,
          };
        } catch {
          return tab;
        }
      }),
    );

    if (refreshed.length === 0 && refreshedCockpits.length === 0) {
      return;
    }

    const refreshedById = new Map([...refreshed, ...refreshedCockpits].map((tab) => [tab.id, tab]));
    setOpenTabs((current) => current.map((tab) => refreshedById.get(tab.id) ?? tab));
  }

  async function handleHarnessEvent(event: HarnessGuiEvent) {
    const note = event.note ?? `${event.eventType} · ${event.filePaths.length} file(s)`;
    const wasKnownSession = event.harnessSessionId
      ? recentHarnessSessionsRef.current.some((session) => session.id === event.harnessSessionId)
      : false;

    if (event.harnessSessionId) {
      setRecentHarnessSessions((current) => upsertHarnessSessionCandidate(current, event.harnessSessionId!, event.harnessSessionLabel, note));
    }

    if (!followHarness || activeTerminalSessionId === null) {
      return;
    }

    if (event.guiTerminalSessionId !== String(activeTerminalSessionId)) {
      return;
    }

    if (event.filePaths.length > 0) {
      await refreshTouchedFiles(event.filePaths);
    }

    let workspaceSnapshot = workspace;
    if (!workspaceSnapshot) {
      workspaceSnapshot = await refreshWorkspaceSummary();
      if (!workspaceSnapshot) {
        return;
      }
    }

    let checklistPath: string | null = null;
    if (event.taskPath) {
      let taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
      if (!taskMatch) {
        workspaceSnapshot = await refreshWorkspaceSummary();
        if (workspaceSnapshot) {
          taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
        }
      }

      if (taskMatch) {
        setSelectedEpicId(taskMatch.epic.id);
        setSelectedTaskPath(taskMatch.task.path);
        setBrowsedTaskPath(taskMatch.task.path);
        setSidebarView("tasks");
        checklistPath = `${taskMatch.task.path}/checklist.md`;
      }
    }

    if (!wasKnownSession && checklistPath) {
      await openHarnessContextFile(checklistPath);
      return;
    }

    const primaryPath = event.primaryPath ?? event.filePaths[0] ?? null;
    if (primaryPath) {
      await openHarnessContextFile(primaryPath);
    }
  }

  async function openHarnessContextFile(path: string) {
    const source = resolveHarnessOpenSource(workspace, path);
    await openFile(path, source);
  }

  async function loadGitStatus(path: string) {
    setIsLoadingGitStatus(true);

    try {
      const nextStatus = await invoke<GitRepoStatus | null>("list_git_changes", { path });
      setGitStatus(nextStatus);
      setSelectedDiffPath((current) => {
        if (current && nextStatus?.files.some((file) => file.path === current)) {
          return current;
        }

        return nextStatus?.files[0]?.path ?? null;
      });
      setWorkspaceError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`Failed to inspect git changes: ${message}`);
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
        try {
          modified = await invoke<string>("read_workspace_file", { path });
        } catch {
          modified = "";
        }
      }

      const isDirty = openProjectTab?.isDirty ?? false;

      setMarkdownDiff({ original, modified });
      setMarkdownDiffNotice(isDirty ? "Unsaved editor changes are not included in this diff yet." : null);
      setWorkspaceError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`Failed to load diff for ${path}: ${message}`);
    } finally {
      setIsLoadingDiff(false);
    }
  }

  async function saveTabContent(tabId: string, path: string, content: string) {
    try {
      await invoke("write_workspace_file", { path, content });
      setOpenTabs((current) =>
        current.map((tab) =>
          tab.id === tabId
            ? {
                ...tab,
                savedContent: content,
                isDirty: tab.content !== content,
              }
            : tab,
        ),
      );
      setWorkspaceError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceError(`Failed to save file ${path}: ${message}`);
    }
  }

  function handleEditorChange(value: string | undefined) {
    if (!activeTab || activeTab.isReadOnly) {
      return;
    }

    const nextContent = value ?? "";
    setOpenTabs((current) =>
      current.map((tab) =>
        tab.id === activeTab.id
          ? {
              ...tab,
              content: nextContent,
              isDirty: nextContent !== tab.savedContent,
            }
          : tab,
      ),
    );
  }

  useEffect(() => {
    const liveTabIds = new Set(openTabs.map((tab) => tab.id));

    Object.entries(autosaveTimeoutsRef.current).forEach(([tabId, timeoutId]) => {
      if (!liveTabIds.has(tabId)) {
        window.clearTimeout(timeoutId);
        delete autosaveTimeoutsRef.current[tabId];
      }
    });

    openTabs.forEach((tab) => {
      if (tab.isReadOnly || tab.isImage || !tab.isDirty) {
        if (autosaveTimeoutsRef.current[tab.id]) {
          window.clearTimeout(autosaveTimeoutsRef.current[tab.id]);
          delete autosaveTimeoutsRef.current[tab.id];
        }
        return;
      }

      if (autosaveTimeoutsRef.current[tab.id]) {
        window.clearTimeout(autosaveTimeoutsRef.current[tab.id]);
      }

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
    if (!selectedDiffPath) {
      setMarkdownDiff(null);
      setMarkdownDiffNotice(null);
      return;
    }

    void loadDiff(selectedDiffPath);
  }, [selectedDiffPath, openTabs, gitStatus]);

  function closeTab(tabId: string) {
    setOpenTabs((current) => {
      const nextTabs = current.filter((tab) => tab.id !== tabId);
      if (activeTabId === tabId) {
        setActiveTabId(nextTabs[nextTabs.length - 1]?.id ?? null);
      }
      return nextTabs;
    });
  }

  return (
    <div className="app-shell">
      {workspaceError ? <div className="error-banner">{workspaceError}</div> : null}

      <main
        ref={workspaceLayoutRef}
        className="workspace-layout"
        style={{
          ["--sidebar-width" as string]: `${sidebarWidth}px`,
          ["--terminal-height" as string]: `${terminalHeight}px`,
        }}
      >
        <div className="top-layout">
        <aside className="left-sidebar panel">
          <div className="panel-header">
            <div className="tab-strip">
              <button
                className={sidebarView === "tasks" ? "tab active" : "tab"}
                onClick={() => setSidebarView("tasks")}
              >
                Tasks
              </button>
              <button
                className={sidebarView === "project" ? "tab active" : "tab"}
                onClick={() => setSidebarView("project")}
              >
                Files
              </button>
              <button
                className={sidebarView === "diff" ? "tab active" : "tab"}
                onClick={() => setSidebarView("diff")}
              >
                Diff
              </button>
            </div>
          </div>

          <div className="panel-body sidebar-body">
            <div className="sidebar-current-task">
              <div className="task-card selected-task-card compact-current-task-card">
                <div className="compact-task-title harness-controls-row compact-current-task-header">
                  <div className="section-title no-margin">Current task</div>
                </div>
                {selectedTask ? (
                  <>
                    <div className="task-title compact-task-title compact-current-task-title">
                      <span>
                        {selectedTask.id} — {selectedTask.slug}
                      </span>
                      <span className="tree-meta">{selectedTask.latestVersion ?? "no version"}</span>
                    </div>
                    <TaskStatusSummary task={selectedTask} />
                    <div className="artifact-actions compact-actions">
                      <button className="secondary-button compact-button" onClick={() => void openTaskCockpit()}>🧭 Cockpit</button>
                      <button className="secondary-button compact-button" onClick={() => void openTaskArtifact("checklist.md")}>☑ Checklist</button>
                      <button className="secondary-button compact-button" onClick={() => void openTaskArtifact("plan.md")} disabled={!selectedTask.latestVersion}>📝 Plan</button>
                      <button className="secondary-button compact-button" onClick={() => void openTaskArtifact("trace.md")} disabled={!selectedTask.latestVersion}>🕘 Trace</button>
                      <button className="secondary-button compact-button" onClick={() => void revealTaskInProjectBrowser()}>📁 Reveal</button>
                    </div>
                  </>
                ) : (
                  <EmptyState
                    title="No task selected"
                    body="Current task is assigned by the live CLI session."
                  />
                )}
              </div>
            </div>

            <div className="sidebar-scroll-section">
            {sidebarView === "project" ? (
              workspace ? (
                <section className="project-tree-section">
                  <div className="section-title-row">
                    <div className="section-title no-margin">Files</div>
                    <div className="task-filter-row">
                      {isFileSearchVisible ? (
                        <>
                          <input
                            ref={fileSearchInputRef}
                            className="sidebar-search-input"
                            value={fileSearchQuery}
                            onChange={(event) => setFileSearchQuery(event.target.value)}
                            placeholder="Search filenames"
                            aria-label="Search filenames"
                          />
                          <button
                            className="secondary-button compact-button icon-button"
                            onClick={() => {
                              setIsFileSearchVisible(false);
                              setFileSearchQuery("");
                            }}
                            title="Close search"
                            aria-label="Close search"
                          >
                            ×
                          </button>
                        </>
                      ) : (
                        <button
                          className="secondary-button compact-button icon-button"
                          onClick={() => setIsFileSearchVisible(true)}
                          title="Search files"
                          aria-label="Search files"
                        >
                          <svg viewBox="0 0 16 16" aria-hidden="true">
                            <circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                            <path d="M10.4 10.4 13.2 13.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                          </svg>
                        </button>
                      )}
                      <button
                        className="secondary-button compact-button icon-button"
                        onClick={() => void refreshProjectTree()}
                        title="Refresh files"
                        aria-label="Refresh files"
                      >
                        <svg viewBox="0 0 16 16" aria-hidden="true">
                          <path d="M13 3.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M12.4 6A5 5 0 1 0 13 9.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    </div>
                  </div>
                  {isFileSearchVisible && fileSearchQuery.trim() ? (
                    <FileSearchResults
                      query={fileSearchQuery}
                      results={fileSearchResults}
                      isSearching={isSearchingFiles}
                      onOpenFile={(path) => void openFile(path, "project")}
                    />
                  ) : (
                    <ProjectTreePanel
                      treeRef={projectTreeRef}
                      data={projectTreeData}
                      rootPath={workspace.root}
                      expandedPaths={expandedPaths}
                      loadingDirectories={loadingDirectories}
                      onToggleDirectory={toggleDirectory}
                      onOpenFile={openFile}
                      onCreateDirectory={createDirectoryInProjectTree}
                      onCreateMarkdownFile={(parentPath) => createFileInProjectTree(parentPath, "md")}
                      onCreateTextFile={(parentPath) => createFileInProjectTree(parentPath, "txt")}
                      onDeleteEntry={(parentPath, targetPath, kind) => setDeleteEntryRequest({ parentPath, targetPath, kind })}
                      selection={projectSelection}
                    />
                  )}
                </section>
              ) : (
                <EmptyState
                  title="Workspace unavailable"
                  body="The app resolves the km-repo-tasks workspace root automatically from its runtime location. If discovery fails, verify it is running from inside the km-repo-tasks checkout."
                />
              )
            ) : sidebarView === "tasks" && workspace ? (
              <section className="task-surface">
                <div className="section-title-row">
                  <div className="section-title no-margin">Tasks</div>
                  <div className="task-filter-row">
                    <button
                      className="secondary-button compact-button icon-button"
                      onClick={() => void refreshWorkspaceSummary()}
                      title="Refresh tasks"
                      aria-label="Refresh tasks"
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M13 3.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M12.4 6A5 5 0 1 0 13 9.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <button
                      className={hideDone ? "secondary-button compact-button icon-button active-toggle" : "secondary-button compact-button icon-button"}
                      onClick={() => setHideDone((current) => !current)}
                      title={hideDone ? "Show done" : "Hide done"}
                      aria-label={hideDone ? "Show done" : "Hide done"}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M2.5 3.5h11l-4.3 5v3.1l-2.4 1.4V8.5z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                        {hideDone ? <path d="M3 13 13 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /> : null}
                      </svg>
                    </button>
                  </div>
                </div>
                <EpicTaskGroup
                  title="Ongoing"
                  epics={groupedEpics.ongoing}
                  selectedEpicId={selectedEpicId}
                  selectedTaskPath={highlightedTaskPath}
                  hideCompletedTasks={hideDone}
                  onToggleEpic={(epicId) => {
                    if (selectedEpicId === epicId) {
                      setSelectedEpicId(null);
                      return;
                    }

                    setSelectedEpicId(epicId);
                  }}
                  onOpenTask={(task) => {
                    setBrowsedTaskPath(task.path);
                  }}
                  onOpenTaskArtifact={(task, fileName) => {
                    void openTaskArtifactForTask(task, fileName);
                  }}
                  onRevealTask={(taskPath) => {
                    void revealTaskPathInProjectBrowser(taskPath);
                  }}
                />
                <EpicTaskGroup
                  title="Initiatives"
                  epics={groupedEpics.activeInitiatives}
                  selectedEpicId={selectedEpicId}
                  selectedTaskPath={highlightedTaskPath}
                  hideCompletedTasks={hideDone}
                  onToggleEpic={(epicId) => {
                    if (selectedEpicId === epicId) {
                      setSelectedEpicId(null);
                      return;
                    }

                    setSelectedEpicId(epicId);
                  }}
                  onOpenTask={(task) => {
                    setBrowsedTaskPath(task.path);
                  }}
                  onOpenTaskArtifact={(task, fileName) => {
                    void openTaskArtifactForTask(task, fileName);
                  }}
                  onRevealTask={(taskPath) => {
                    void revealTaskPathInProjectBrowser(taskPath);
                  }}
                />
                <EpicTaskGroup
                  title="Completed initiatives"
                  epics={groupedEpics.completedInitiatives}
                  selectedEpicId={selectedEpicId}
                  selectedTaskPath={highlightedTaskPath}
                  hideCompletedTasks={hideDone}
                  onToggleEpic={(epicId) => {
                    if (selectedEpicId === epicId) {
                      setSelectedEpicId(null);
                      return;
                    }

                    setSelectedEpicId(epicId);
                  }}
                  onOpenTask={(task) => {
                    setBrowsedTaskPath(task.path);
                  }}
                  onOpenTaskArtifact={(task, fileName) => {
                    void openTaskArtifactForTask(task, fileName);
                  }}
                  onRevealTask={(taskPath) => {
                    void revealTaskPathInProjectBrowser(taskPath);
                  }}
                />
              </section>
            ) : sidebarView === "diff" ? (
              <section className="task-surface">
                {isLoadingGitStatus ? (
                  <EmptyState title="Loading git status" body="Inspecting changed files…" />
                ) : !gitStatus ? (
                  <EmptyState title="No git repo in context" body="The current workspace context is not inside a git repository the diff viewer can inspect." />
                ) : gitStatus.files.length === 0 ? (
                  <EmptyState title="Working tree clean" body="No modified, staged, or untracked files were found for the current repo context." />
                ) : (
                  <div className="diff-file-groups">
                    <section>
                      <div className="section-title">Changed</div>
                      {groupedGitFiles.changed.length === 0 ? (
                        <div className="muted-note">No changed files.</div>
                      ) : (
                        <ul className="tree-list">
                          {groupedGitFiles.changed.map((file) => (
                            <DiffFileListItem
                              key={file.path}
                              file={file}
                              selectedDiffPath={selectedDiffPath}
                              onSelectDiffPath={setSelectedDiffPath}
                            />
                          ))}
                        </ul>
                      )}
                    </section>

                    <section>
                      <div className="section-title">New files</div>
                      {groupedGitFiles.added.length === 0 ? (
                        <div className="muted-note">No new files.</div>
                      ) : (
                        <ul className="tree-list">
                          {groupedGitFiles.added.map((file) => (
                            <DiffFileListItem
                              key={file.path}
                              file={file}
                              selectedDiffPath={selectedDiffPath}
                              onSelectDiffPath={setSelectedDiffPath}
                            />
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>
                )}
              </section>
            ) : (
              <EmptyState
                title="Task explorer unavailable"
                body="The app needs to be running from inside the km-repo-tasks checkout so it can resolve the workspace root and discover epics/tasks automatically."
              />
            )}
            </div>
          </div>
        </aside>

        <div
          className="panel-resizer vertical-resizer"
          onMouseDown={startSidebarResize}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
        />

        <section className="panel editor-panel">
            <div className="panel-header editor-tabs">
              {sidebarView === "diff" ? null : (
                <>
                  <div className="tab-strip grow">
                    {openTabs.length > 0 ? (
                      openTabs.map((tab) => (
                        <button
                          key={tab.id}
                          className={activeTabId === tab.id ? "tab active closable-tab" : "tab closable-tab"}
                          onClick={() => {
                            setActiveTabId(tab.id);
                            if (tab.isMarkdown && tab.isReadOnly) {
                              setMarkdownMode("preview");
                            }
                          }}
                        >
                          <span>
                            {tab.name}
                            {tab.isReadOnly ? " · view" : ""}
                          </span>
                          <span
                            className="close-x"
                            onClick={(event) => {
                              event.stopPropagation();
                              closeTab(tab.id);
                            }}
                          >
                            ×
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="tab active">Welcome</div>
                    )}
                  </div>

                  {activeTab?.isMarkdown ? (
                    <div className="tab-strip">
                      {(activeTab.isReadOnly ? (["preview"] as MarkdownMode[]) : (["source", "preview", "split"] as MarkdownMode[])).map((mode) => (
                        <button
                          key={mode}
                          className={markdownMode === mode ? "tab active" : "tab"}
                          onClick={() => setMarkdownMode(mode)}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </div>

            <div className="panel-body editor-surface">
              {sidebarView === "diff" ? (
                <DiffViewerPane
                  selectedDiffPath={selectedDiffPath}
                  diffContent={markdownDiff}
                  diffNotice={markdownDiffNotice}
                  isLoadingDiff={isLoadingDiff}
                />
              ) : activeTab ? (
                activeTab.source === "task-cockpit" ? (
                  <TaskCockpitPane
                    task={activeTab.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null : null}
                    checklistPath={activeTab.cockpitChecklistPath ?? joinPath(activeTab.path, "checklist.md")}
                    checklistContent={activeTab.cockpitChecklistContent ?? ""}
                    tracePath={activeTab.cockpitTracePath ?? null}
                    traceContent={activeTab.cockpitTraceContent ?? null}
                    isWhatsLeftExpanded={isWhatsLeftExpanded}
                    onToggleWhatsLeft={() => setIsWhatsLeftExpanded((current) => !current)}
                    onOpenMarkdownLink={(path, href) => {
                      void handleMarkdownLinkClick({ ...activeTab, path }, href);
                    }}
                    onOpenTaskArtifact={(fileName) => {
                      const cockpitTask = activeTab.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null : null;
                      if (cockpitTask) {
                        void openTaskArtifactForTask(cockpitTask, fileName);
                      }
                    }}
                  />
                ) : activeTab.isImage ? (
                  <div className="image-preview-surface">
                    {activeTab.imageUrl ? (
                      <img className="image-preview" src={activeTab.imageUrl} alt={activeTab.name} />
                    ) : (
                      <EmptyState title="Image unavailable" body="The image preview could not be prepared." />
                    )}
                  </div>
                ) : activeTab.isMarkdown ? (
                  <div className={markdownMode === "split" ? "markdown-layout split" : "markdown-layout"}>
                    {markdownMode !== "preview" ? (
                      <div className="editor-pane markdown-pane">
                        <Editor
                          height="100%"
                          defaultLanguage={activeTab.language}
                          language={activeTab.language}
                          value={activeTab.content}
                          theme="vs-dark"
                          onChange={handleEditorChange}
                          options={{
                            minimap: { enabled: false },
                            scrollbar: {
                              verticalScrollbarSize: 6,
                              horizontalScrollbarSize: 6,
                              useShadows: false,
                            },
                            overviewRulerLanes: 0,
                            hideCursorInOverviewRuler: true,
                            fontSize: 13,
                            wordWrap: "on",
                            automaticLayout: true,
                            readOnly: activeTab.isReadOnly,
                          }}
                        />
                      </div>
                    ) : null}

                    {markdownMode !== "source" ? (
                      <MarkdownPreviewPane
                        tab={activeTab}
                        isWhatsLeftExpanded={isWhatsLeftExpanded}
                        onToggleWhatsLeft={() => setIsWhatsLeftExpanded((current) => !current)}
                        onOpenMarkdownLink={(href) => {
                          void handleMarkdownLinkClick(activeTab, href);
                        }}
                      />
                    ) : null}
                  </div>
                ) : (
                  <div className="editor-pane">
                    <Editor
                      height="100%"
                      defaultLanguage={activeTab.language}
                      language={activeTab.language}
                      value={activeTab.content}
                      theme="vs-dark"
                      onChange={handleEditorChange}
                      options={{
                        minimap: { enabled: false },
                        scrollbar: {
                          verticalScrollbarSize: 6,
                          horizontalScrollbarSize: 6,
                          useShadows: false,
                        },
                        overviewRulerLanes: 0,
                        hideCursorInOverviewRuler: true,
                        fontSize: 13,
                        automaticLayout: true,
                        readOnly: activeTab.isReadOnly,
                      }}
                    />
                  </div>
                )
              ) : (
                <div className="welcome-grid minimal-welcome">
                  <div className="content-card welcome-hero-card minimal-welcome-card">
                    <div className="hero-title">RepoHub GUI</div>
                    <p>
                      An <strong>AI-operated execution workspace</strong> for planning, running, and tracking structured work in files.
                    </p>
                    <p>
                      <strong>KISS — no fancy tools, just paper.</strong> The operator sets direction. The harness holds state. The model executes. Plan in <code>plan.md</code>, log in <code>trace.md</code>, track in <code>checklist.md</code>. State lives in files. Git ties it together.
                    </p>
                    <ul className="welcome-bullet-list">
                      <li>Think <strong>expedition map</strong>, <strong>field notebook</strong>, <strong>aviation checklist</strong>, <strong>post-flight review</strong>.</li>
                      <li><strong>Tasks</strong> expose the working state instead of hiding it behind tool magic.</li>
                      <li><strong>Files</strong> keep the workspace direct and editable.</li>
                      <li><strong>Terminal</strong> is the operating surface for <code>/rh-task</code>, <code>/rh-checkpoint</code>, and the harness flow.</li>
                      <li><strong>Current task</strong> comes from the live CLI session, so anyone can pick up mid-job without ambiguity.</li>
                    </ul>
                    <div className="artifact-actions compact-actions welcome-actions">
                      <button className="text-link-button" onClick={() => void openFile("README.md", "project")}>Open README.md</button>
                      <button className="text-link-button" onClick={() => void openFile("SETUP.md", "project")}>Open SETUP.md</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
        </section>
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
            setFollowHarness={setFollowHarness}
            setActiveSessionId={setActiveTerminalSessionId}
          />
        </section>
      </main>

      {createEntryRequest ? (
        <div className="modal-backdrop" onClick={() => setCreateEntryRequest(null)}>
          <div
            className="modal-card"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void submitCreateEntryRequest();
              }
            }}
          >
            <div className="hero-title modal-title">
              {createEntryRequest.kind === "directory"
                ? "New folder"
                : `New .${createEntryRequest.kind} file`}
            </div>
            <input
              className="modal-input"
              autoFocus
              value={createEntryRequest.value}
              onChange={(event) =>
                setCreateEntryRequest((current) => (current ? { ...current, value: event.target.value } : current))
              }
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

type ProjectTreePanelProps = {
  treeRef: RefObject<TreeApi<ProjectTreeNode> | null>;
  data: ProjectTreeNode[];
  rootPath: string;
  expandedPaths: string[];
  loadingDirectories: string[];
  onToggleDirectory: (path: string) => Promise<void>;
  onOpenFile: (path: string) => Promise<void>;
  onCreateDirectory: (parentPath: string) => void;
  onCreateMarkdownFile: (parentPath: string) => void;
  onCreateTextFile: (parentPath: string) => void;
  onDeleteEntry: (parentPath: string, targetPath: string, kind: "file" | "directory") => void;
  selection: string | null;
};

function FileSearchResults({
  query,
  results,
  isSearching,
  onOpenFile,
}: {
  query: string;
  results: FileSearchResult[];
  isSearching: boolean;
  onOpenFile: (path: string) => void;
}) {
  if (isSearching) {
    return <EmptyState title="Searching files" body={`Looking for “${query.trim()}”...`} />;
  }

  if (results.length === 0) {
    return <EmptyState title="No files found" body={`No files matched “${query.trim()}”.`} />;
  }

  return (
    <div className="file-search-results">
      <div className="file-search-summary">{results.length} result{results.length === 1 ? "" : "s"}</div>
      <ul className="tree-list">
        {results.map((result) => (
          <li key={result.path}>
            <button className="tree-button file-search-result" onClick={() => onOpenFile(result.path)}>
              <span className="tree-node-label">
                <span className="tree-node-icon file-node-icon">📄</span>
                <span className="tree-node-name">{result.name}</span>
              </span>
              <span className="tree-meta file-search-path">{result.relativePath}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProjectTreePanel({
  treeRef,
  data,
  rootPath,
  expandedPaths,
  loadingDirectories,
  onToggleDirectory,
  onOpenFile,
  onCreateDirectory,
  onCreateMarkdownFile,
  onCreateTextFile,
  onDeleteEntry,
  selection,
}: ProjectTreePanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 280, height: 320 });
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    createParentPath: string;
    deleteParentPath: string;
    targetPath: string;
    targetKind: "file" | "directory";
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }

      setSize({
        width: Math.max(180, Math.floor(entry.contentRect.width)),
        height: Math.max(180, Math.floor(entry.contentRect.height)),
      });
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    expandedPaths.forEach((path) => {
      treeRef.current?.open(path);
    });
  }, [expandedPaths, treeRef]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    const close = () => setContextMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };

    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [contextMenu]);

  return (
    <div
      ref={containerRef}
      className="project-tree-panel"
      onContextMenu={(event) => {
        event.preventDefault();
        setContextMenu({
          x: event.clientX,
          y: event.clientY,
          createParentPath: rootPath,
          deleteParentPath: rootPath,
          targetPath: rootPath,
          targetKind: "directory",
        });
      }}
    >
      <Tree<ProjectTreeNode>
        ref={treeRef}
        data={data}
        width={size.width}
        height={size.height}
        rowHeight={28}
        indent={18}
        paddingTop={2}
        paddingBottom={2}
        overscanCount={6}
        selection={selection ?? undefined}
        idAccessor="id"
        childrenAccessor="children"
        disableDrag
        disableDrop
        disableEdit
        openByDefault={false}
        className="project-arborist"
        rowClassName="project-arborist-row"
        onToggle={(id) => {
          const node = findProjectTreeNode(data, id);
          if (node?.isDirectory) {
            void onToggleDirectory(node.path);
          }
        }}
      >
        {(props) => (
          <ProjectTreeNodeRow
            {...props}
            loadingDirectories={loadingDirectories}
            onOpenFile={onOpenFile}
            onOpenCreateMenu={(menu, event) => {
              event.preventDefault();
              event.stopPropagation();
              setContextMenu({ x: event.clientX, y: event.clientY, ...menu });
            }}
          />
        )}
      </Tree>
      {contextMenu ? (
        <div
          className="project-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button className="project-context-menu-item" onClick={() => {
            onCreateDirectory(contextMenu.createParentPath);
            setContextMenu(null);
          }}>
            New folder
          </button>
          <button className="project-context-menu-item" onClick={() => {
            onCreateMarkdownFile(contextMenu.createParentPath);
            setContextMenu(null);
          }}>
            New .md file
          </button>
          <button className="project-context-menu-item" onClick={() => {
            onCreateTextFile(contextMenu.createParentPath);
            setContextMenu(null);
          }}>
            New .txt file
          </button>
          {contextMenu.targetPath !== rootPath ? (
            <button className="project-context-menu-item danger-menu-item" onClick={() => {
              onDeleteEntry(contextMenu.deleteParentPath, contextMenu.targetPath, contextMenu.targetKind);
              setContextMenu(null);
            }}>
              {contextMenu.targetKind === "directory" ? "Delete folder" : "Delete file"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ProjectTreeNodeRow({
  node,
  style,
  dragHandle,
  loadingDirectories,
  onOpenFile,
  onOpenCreateMenu,
}: {
  node: NodeApi<ProjectTreeNode>;
  style: CSSProperties;
  dragHandle?: (el: HTMLDivElement | null) => void;
  loadingDirectories: string[];
  onOpenFile: (path: string) => Promise<void>;
  onOpenCreateMenu: (menu: {
    createParentPath: string;
    deleteParentPath: string;
    targetPath: string;
    targetKind: "file" | "directory";
  }, event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const isLoading = loadingDirectories.includes(node.data.path);

  return (
    <div style={style} ref={dragHandle}>
      <button
        className={[
          "tree-button",
          "arborist-node-button",
          node.data.isDirectory ? "directory-node-button" : "file-node-button",
          node.isSelected ? "active" : "",
        ].filter(Boolean).join(" ")}
        onClick={() => {
          if (node.data.isDirectory) {
            node.toggle();
            return;
          }

          void onOpenFile(node.data.path);
        }}
        onContextMenu={(event) => onOpenCreateMenu({
          createParentPath: node.data.isDirectory ? node.data.path : dirnamePath(node.data.path),
          deleteParentPath: dirnamePath(node.data.path),
          targetPath: node.data.path,
          targetKind: node.data.isDirectory ? "directory" : "file",
        }, event)}
      >
        <span className="tree-node-label">
          <span className={node.data.isDirectory ? "tree-node-icon directory-node-icon" : "tree-node-icon file-node-icon"}>
            {node.data.isDirectory ? "📁" : "📄"}
          </span>
          <span className="tree-node-name">{node.data.name}</span>
        </span>
        {isLoading ? <span className="tree-meta tree-kind-badge directory-kind-badge">loading</span> : null}
      </button>
    </div>
  );
}

function DiffFileListItem({
  file,
  selectedDiffPath,
  onSelectDiffPath,
}: {
  file: GitChangedFile;
  selectedDiffPath: string | null;
  onSelectDiffPath: (path: string | null) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={selectedDiffPath === file.path ? "tree-button active task-button diff-file-row" : "tree-button task-button diff-file-row"}
        onClick={() => onSelectDiffPath(file.path)}
      >
        <span className="task-button-main">
          <span className="tree-node-label">{file.repoRelativePath}</span>
          <span className="tree-meta">{file.status}</span>
        </span>
      </button>
    </li>
  );
}

function DiffViewerPane({
  selectedDiffPath,
  diffContent,
  diffNotice,
  isLoadingDiff,
}: {
  selectedDiffPath: string | null;
  diffContent: { original: string; modified: string } | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
}) {
  return isLoadingDiff ? (
    <EmptyState title="Loading diff" body="Preparing HEAD vs working-tree comparison…" />
  ) : selectedDiffPath && diffContent ? (
    <div className="diff-viewer-pane">
      <div className="diff-meta-row">
        <span className="tree-meta">{selectedDiffPath}</span>
        {diffNotice ? <span className="muted-note">{diffNotice}</span> : null}
      </div>
      <div className="editor-pane diff-editor-pane">
        <DiffEditor
          height="100%"
          original={diffContent.original}
          modified={diffContent.modified}
          language={inferLanguage(selectedDiffPath)}
          theme="vs-dark"
          options={{
            readOnly: true,
            renderSideBySide: true,
            minimap: { enabled: false },
            scrollbar: {
              verticalScrollbarSize: 6,
              horizontalScrollbarSize: 6,
              useShadows: false,
            },
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            fontSize: 13,
            automaticLayout: true,
          }}
        />
      </div>
    </div>
  ) : (
    <EmptyState title="Pick a changed file" body="Select a file from the left to inspect its diff against HEAD." />
  );
}

function EpicTaskGroup({
  title,
  epics,
  selectedEpicId,
  selectedTaskPath,
  hideCompletedTasks,
  headerActions,
  onToggleEpic,
  onOpenTask,
  onOpenTaskArtifact,
  onRevealTask,
}: {
  title: string;
  epics: EpicSummary[];
  selectedEpicId: string | null;
  selectedTaskPath: string | null;
  hideCompletedTasks: boolean;
  headerActions?: React.ReactNode;
  onToggleEpic: (epicId: string) => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
}) {
  if (epics.length === 0) {
    return null;
  }

  return (
    <section>
      <div className="section-title-row">
        <div className="section-title no-margin">{title}</div>
        {headerActions ? <div className="task-filter-row">{headerActions}</div> : null}
      </div>
      <ul className="tree-list">
        {epics.map((epic) => {
          const visibleTasks = filterVisibleTasks(epic.tasks, hideCompletedTasks);
          const groupedTasks = groupTasksByStatus(visibleTasks);
          const epicProgressPercent = computeEpicProgressPercent(epic.tasks);

          return (
            <li key={epic.path}>
              <button
                className={selectedEpicId === epic.id ? "tree-button task-button epic-button active" : "tree-button task-button epic-button"}
                onClick={() => onToggleEpic(epic.id)}
              >
                <span className="epic-button-main">
                  <span className="epic-chevron" aria-hidden="true">{selectedEpicId === epic.id ? "▾" : "▸"}</span>
                  <span className="epic-id">{epic.id}</span>
                  <span className="tree-meta epic-slug">{epic.slug}</span>
                </span>
                <span className="task-button-meta epic-button-meta">
                  <span className="tree-meta">{visibleTasks.length} tasks</span>
                  <TaskProgressBar percent={epicProgressPercent} progressText={`${epicProgressPercent}%`} />
                  <span className="tree-meta epic-progress-label">{epicProgressPercent}%</span>
                </span>
              </button>
              {selectedEpicId === epic.id ? (
                <ul className="tree-list nested">
                  <TaskBucket
                    title="Todo"
                    tasks={groupedTasks.todo}
                    selectedTaskPath={selectedTaskPath}
                    onOpenTask={onOpenTask}
                    onOpenTaskArtifact={onOpenTaskArtifact}
                    onRevealTask={onRevealTask}
                  />
                  <TaskBucket
                    title="Active"
                    tasks={groupedTasks.active}
                    selectedTaskPath={selectedTaskPath}
                    onOpenTask={onOpenTask}
                    onOpenTaskArtifact={onOpenTaskArtifact}
                    onRevealTask={onRevealTask}
                  />
                  {!hideCompletedTasks ? (
                    <TaskBucket
                      title="Done"
                      tasks={groupedTasks.done}
                      selectedTaskPath={selectedTaskPath}
                      onOpenTask={onOpenTask}
                      onOpenTaskArtifact={onOpenTaskArtifact}
                      onRevealTask={onRevealTask}
                    />
                  ) : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TaskBucket({
  title,
  tasks,
  selectedTaskPath,
  onOpenTask,
  onOpenTaskArtifact,
  onRevealTask,
}: {
  title: string;
  tasks: TaskSummary[];
  selectedTaskPath: string | null;
  onOpenTask: (task: TaskSummary) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
}) {
  if (tasks.length === 0) {
    return null;
  }

  return (
    <li>
      <div className="task-bucket-label">{title}</div>
      <ul className="tree-list nested">
        {tasks.map((task) => {
          const isSelected = selectedTaskPath === task.path;

          return (
            <li key={task.path}>
              <button
                className={isSelected ? "tree-button active task-button" : "tree-button task-button"}
                onClick={() => onOpenTask(task)}
              >
                <span className="task-button-main">
                  <span>
                    {task.id} — {task.slug}
                  </span>
                  <TaskStatusBadge task={task} />
                </span>
                <span className="task-button-meta">
                  <span className="tree-meta">{task.latestVersion ?? "no version"}</span>
                  <TaskProgressBar task={task} />
                  <span className="tree-meta task-progress-label">{task.progressPercent ?? 0}%</span>
                </span>
                {isSelected ? (
                  <span className="task-inline-actions">
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "checklist.md");
                      }}
                    >
                      ☑ Checklist
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "plan.md");
                      }}
                    >
                      🗺 Plan
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "trace.md");
                      }}
                    >
                      🧭 Trace
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onRevealTask(task.path);
                      }}
                    >
                      📁 Reveal
                    </span>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

function TaskStatusSummary({ task }: { task: TaskSummary }) {
  const toneClass = statusToneClass(task.statusText);

  return (
    <div className="task-status-summary">
      <div className="task-status-row">
        <span className={`task-status-badge ${toneClass}`}>{compactStatus(task.statusText)}</span>
      </div>
      <TaskProgressBar task={task} />
    </div>
  );
}

function TerminalPanel({
  workspaceRoot,
  activeFilePath,
  selectedTaskPath,
  terminalHeight,
  followHarness,
  activeSessionId,
  setFollowHarness,
  setActiveSessionId,
}: {
  workspaceRoot: string | null;
  activeFilePath: string | null;
  selectedTaskPath: string | null;
  terminalHeight: number;
  followHarness: boolean;
  activeSessionId: number | null;
  setFollowHarness: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveSessionId: React.Dispatch<React.SetStateAction<number | null>>;
}) {
  const [sessions, setSessions] = useState<TerminalSessionInfo[]>([]);
  const containerRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const terminalRefs = useRef<Record<number, Terminal>>({});
  const fitAddonRefs = useRef<Record<number, FitAddon>>({});
  const lastTerminalSizeRefs = useRef<Record<number, { cols: number; rows: number }>>({});
  const fitTimeoutRefs = useRef<Record<number, number[]>>({});
  const postSyncCleanupTimeoutRefs = useRef<Record<number, number[]>>({});
  const closeHandlerRefs = useRef<Record<number, () => void>>({});
  const sessionsRef = useRef<TerminalSessionInfo[]>([]);

  function schedulePostSyncCleanup(sessionId: number) {
    postSyncCleanupTimeoutRefs.current[sessionId]?.forEach((timeoutId) => window.clearTimeout(timeoutId));
    postSyncCleanupTimeoutRefs.current[sessionId] = [40, 120].map((delay) =>
      window.setTimeout(() => {
        const terminal = terminalRefs.current[sessionId];
        if (!terminal) {
          return;
        }

        terminal.refresh(0, Math.max(0, terminal.rows - 1));
        if (delay === 120) {
          fitSession(sessionId, false, "sync-output-end");
        }
      }, delay),
    );
  }

  useEffect(() => {
    const unlistenOutputPromise = listen<TerminalOutputEvent>("terminal-output", (event) => {
      const terminal = terminalRefs.current[event.payload.sessionId];
      if (terminal) {
        terminal.write(event.payload.data);
        if (event.payload.data.includes("\u001b[?2026l")) {
          schedulePostSyncCleanup(event.payload.sessionId);
        }
      }
    });

    const unlistenExitPromise = listen<TerminalExitEvent>("terminal-exit", (event) => {
      const terminal = terminalRefs.current[event.payload.sessionId];
      terminal?.writeln("\r\n[process exited]");
    });

    return () => {
      void unlistenOutputPromise.then((unlisten) => unlisten());
      void unlistenExitPromise.then((unlisten) => unlisten());
    };
  }, []);

  function fitSession(sessionId: number, shouldFocus = false, _reason = "unknown") {
    const fitAddon = fitAddonRefs.current[sessionId];
    const terminal = terminalRefs.current[sessionId];
    const container = containerRefs.current[sessionId];
    const xtermElement = terminal?.element as HTMLElement | undefined;
    if (!fitAddon || !terminal || !container || !xtermElement || container.clientWidth === 0 || container.clientHeight === 0) {
      return;
    }

    fitAddon.fit();

    const nextSize = { cols: terminal.cols, rows: terminal.rows };
    if (nextSize.cols <= 1 || nextSize.rows <= 1) {
      return;
    }

    const cellHeight = (terminal as Terminal & { _core?: { _renderService?: { dimensions?: { css?: { cell?: { height?: number } } } } } })._core?._renderService?.dimensions?.css?.cell?.height ?? 0;
    if (cellHeight > 0) {
      const usedHeight = Math.round(nextSize.rows * cellHeight);
      xtermElement.style.position = "absolute";
      xtermElement.style.left = "0";
      xtermElement.style.right = "0";
      xtermElement.style.bottom = "0";
      xtermElement.style.height = `${usedHeight}px`;
      xtermElement.style.width = "100%";
    }

    const previousSize = lastTerminalSizeRefs.current[sessionId];
    if (!previousSize || previousSize.cols !== nextSize.cols || previousSize.rows !== nextSize.rows) {
      lastTerminalSizeRefs.current[sessionId] = nextSize;
      void invoke("resize_terminal_session", {
        sessionId,
        cols: terminal.cols,
        rows: terminal.rows,
      });
    }

    if (shouldFocus && activeSessionId === sessionId) {
      terminal.focus();
    }
  }

  function scheduleFitSession(sessionId: number, shouldFocus = false, reason = "unknown") {
    fitTimeoutRefs.current[sessionId]?.forEach((timeoutId) => window.clearTimeout(timeoutId));

    const delays = [0, 40, 120, 240];
    fitTimeoutRefs.current[sessionId] = delays.map((delay) =>
      window.setTimeout(() => {
        fitSession(sessionId, shouldFocus, `${reason}:${delay}ms`);
      }, delay),
    );
  }

  useEffect(() => {
    sessions.forEach((session) => {
      const container = containerRefs.current[session.id];
      if (!container || terminalRefs.current[session.id]) {
        return;
      }

      const terminal = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        customGlyphs: false,
        theme: {
          background: "#1e1f22",
          foreground: "#ced0d6",
          cursor: "#83acfc",
          cursorAccent: "#1e1f22",
          selectionBackground: "#2e436e",
          black: "#1e1f22",
          red: "#db5c5c",
          green: "#89cc8e",
          yellow: "#f2c55c",
          blue: "#3574f0",
          magenta: "#955ae0",
          cyan: "#60c0b5",
          white: "#ced0d6",
          brightBlack: "#5a5d63",
          brightRed: "#eb938d",
          brightGreen: "#a0dba5",
          brightYellow: "#f7de8b",
          brightBlue: "#83acfc",
          brightMagenta: "#b589ec",
          brightCyan: "#9bddd6",
          brightWhite: "#f0f1f2",
        },
      });
      const fitAddon = new FitAddon();
      terminal.loadAddon(fitAddon);
      terminal.open(container);
      terminal.onData((data) => {
        void invoke("terminal_write", { sessionId: session.id, data });
      });

      terminalRefs.current[session.id] = terminal;
      fitAddonRefs.current[session.id] = fitAddon;

      closeHandlerRefs.current[session.id] = () => {
        fitTimeoutRefs.current[session.id]?.forEach((timeoutId) => window.clearTimeout(timeoutId));
        postSyncCleanupTimeoutRefs.current[session.id]?.forEach((timeoutId) => window.clearTimeout(timeoutId));
        delete fitTimeoutRefs.current[session.id];
        delete postSyncCleanupTimeoutRefs.current[session.id];
        delete lastTerminalSizeRefs.current[session.id];
        terminal.dispose();
        delete terminalRefs.current[session.id];
        delete fitAddonRefs.current[session.id];
        delete closeHandlerRefs.current[session.id];
      };

      scheduleFitSession(session.id, true, "mount");
    });
  }, [sessions]);

  useEffect(() => {
    if (!activeSessionId) {
      return;
    }

    const fitActive = () => {
      scheduleFitSession(activeSessionId, true, "active-session/window-resize/terminal-height");
    };

    fitActive();
    window.addEventListener("resize", fitActive);
    return () => window.removeEventListener("resize", fitActive);
  }, [activeSessionId, sessions.length, terminalHeight]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    return () => {
      sessionsRef.current.forEach((session) => {
        void invoke("close_terminal_session", { sessionId: session.id });
        closeHandlerRefs.current[session.id]?.();
      });
    };
  }, []);

  async function createSession(cwd?: string | null) {
    if (!workspaceRoot) {
      return;
    }

    const session = await invoke<TerminalSessionInfo>("create_terminal_session", {
      cwd: cwd ?? workspaceRoot,
    });
    setSessions((current) => [...current, session]);
    setActiveSessionId(session.id);
  }

  async function closeSession(sessionId: number) {
    await invoke("close_terminal_session", { sessionId });
    closeHandlerRefs.current[sessionId]?.();
    setSessions((current) => {
      const next = current.filter((session) => session.id !== sessionId);
      if (activeSessionId === sessionId) {
        setActiveSessionId(next[next.length - 1]?.id ?? null);
      }
      return next;
    });
  }

  return (
    <>
      <div className="panel-header editor-tabs terminal-header compact-terminal-header">
        <div className="artifact-actions compact-actions terminal-toolbar-actions terminal-toolbar-left">
          <button
            className={followHarness ? "secondary-button compact-button active-toggle" : "secondary-button compact-button"}
            onClick={() => setFollowHarness((current) => !current)}
            disabled={sessions.length === 0 || activeSessionId === null}
            title={activeSessionId === null ? "Select a terminal tab to enable live updates" : `Live updates ${followHarness ? "on" : "off"} for selected terminal tab`}
          >
            {followHarness ? "Live on" : "Live off"}
          </button>
          <button
            className="secondary-button compact-button"
            onClick={() => void createSession(resolveTerminalCwd(workspaceRoot, activeFilePath, selectedTaskPath))}
            disabled={!workspaceRoot}
          >
            ＋ Terminal
          </button>
        </div>
      </div>
      <div className="panel-body terminal-panel-body">
        {sessions.length === 0 ? (
          <div className="terminal-placeholder">
            <div className="terminal-line prompt">$ no terminal session</div>
            <div className="terminal-line">Create a terminal to run RepoHub commands inside the app.</div>
          </div>
        ) : (
          <div className="terminal-layout">
            <div className="terminal-tab-list" role="tablist" aria-label="Terminal sessions">
              {sessions.map((session) => (
                <button
                  key={session.id}
                  className={activeSessionId === session.id ? "tree-button terminal-tab-button active" : "tree-button terminal-tab-button"}
                  onClick={() => setActiveSessionId(session.id)}
                  role="tab"
                  aria-selected={activeSessionId === session.id}
                  title={followHarness && activeSessionId === session.id ? `${formatTerminalSessionLabel(session.id)} · live source` : formatTerminalSessionLabel(session.id)}
                >
                  <span className="terminal-tab-main">
                    <span className="terminal-tab-label">{formatTerminalSessionLabel(session.id)}</span>
                    {followHarness && activeSessionId === session.id ? <span className="terminal-live-badge">Live</span> : null}
                  </span>
                  <span
                    className="close-x"
                    onClick={(event) => {
                      event.stopPropagation();
                      void closeSession(session.id);
                    }}
                  >
                    ×
                  </span>
                </button>
              ))}
            </div>
            <div className="terminal-session-stack">
              {sessions.map((session) => (
                <div
                  key={session.id}
                  className={activeSessionId === session.id ? "terminal-session active" : "terminal-session hidden"}
                >
                  <div
                    className="terminal-canvas"
                    ref={(node) => {
                      containerRefs.current[session.id] = node;
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function TaskStatusBadge({ task }: { task: TaskSummary }) {
  return <span className={`task-status-badge ${statusToneClass(task.statusText)}`}>{compactStatus(task.statusText)}</span>;
}

function TaskProgressBar({
  task,
  percent: explicitPercent,
  progressText,
}: {
  task?: TaskSummary;
  percent?: number;
  progressText?: string | null;
}) {
  const percent = explicitPercent ?? task?.progressPercent ?? 0;
  const label = progressText ?? task?.progressText ?? `${percent}%`;

  return (
    <span className="task-progress" aria-label={label}>
      <span className="task-progress-fill" style={{ width: `${percent}%` }} />
    </span>
  );
}

type EmptyStateProps = {
  title: string;
  body: string;
};

type ParsedChecklistItem = {
  text: string;
  checked: boolean | null;
  children: ParsedChecklistItem[];
};

type ParsedChecklistSection = {
  heading: string;
  body: string;
};

type ParsedChecklistDocument = {
  intro: string;
  sections: ParsedChecklistSection[];
  whatsLeft: ParsedChecklistItem[];
  phases: ParsedChecklistItem[];
  outputs: ParsedChecklistItem[];
  narrativeSections: ParsedChecklistSection[];
  hasStructuredSurface: boolean;
};

type ParsedTraceEntry = {
  heading: string;
  body: string;
  sourceIndex: number;
};

type ParsedTraceDocument = {
  intro: string;
  entries: ParsedTraceEntry[];
  hasStructuredSurface: boolean;
};

function EmptyState({ title, body }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <div className="empty-title">{title}</div>
      <p>{body}</p>
    </div>
  );
}

function MarkdownPreviewPane({
  tab,
  isWhatsLeftExpanded,
  onToggleWhatsLeft,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const structuredChecklist = useMemo(
    () => (isChecklistPath(tab.path) ? parseChecklistDocument(tab.content) : null),
    [tab.path, tab.content],
  );
  const structuredTrace = useMemo(
    () => (isTracePath(tab.path) ? parseTraceDocument(tab.content) : null),
    [tab.path, tab.content],
  );

  if (structuredChecklist?.hasStructuredSurface) {
    return (
      <ChecklistStructuredPane
        tab={tab}
        document={structuredChecklist}
        isWhatsLeftExpanded={isWhatsLeftExpanded}
        onToggleWhatsLeft={onToggleWhatsLeft}
        onOpenMarkdownLink={onOpenMarkdownLink}
      />
    );
  }

  if (structuredTrace?.hasStructuredSurface) {
    return <TracePreviewPane tab={tab} document={structuredTrace} onOpenMarkdownLink={onOpenMarkdownLink} />;
  }

  return (
    <div className="markdown-preview">
      <MarkdownContent tab={tab} content={tab.content} onOpenMarkdownLink={onOpenMarkdownLink} />
    </div>
  );
}

function ChecklistStructuredPane({
  tab,
  document,
  isWhatsLeftExpanded,
  onToggleWhatsLeft,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  document: ParsedChecklistDocument;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const overviewEntries = buildChecklistOverview(document);

  return (
    <div className="markdown-preview checklist-structured-preview">
      {overviewEntries ? (
        <ChecklistOverviewBar entries={overviewEntries} />
      ) : document.intro.trim() ? (
        <section className="checklist-panel checklist-markdown-panel">
          <div className="checklist-panel-title">Overview</div>
          <MarkdownContent tab={tab} content={document.intro} onOpenMarkdownLink={onOpenMarkdownLink} />
        </section>
      ) : null}

      {document.whatsLeft.length > 0 ? (
        <section className="checklist-panel checklist-resume-panel collapsible-resume-panel">
          <button type="button" className="checklist-collapse-toggle" onClick={onToggleWhatsLeft}>
            <span className="checklist-collapse-toggle-main">
              <span className="checklist-panel-eyebrow">Resume</span>
              <span className="checklist-panel-title">What&apos;s left</span>
            </span>
            <span className="checklist-collapse-toggle-meta">
              <ChecklistSummaryBadge items={document.whatsLeft} />
              <span className="checklist-collapse-chevron" aria-hidden="true">{isWhatsLeftExpanded ? "▾" : "▸"}</span>
            </span>
          </button>
          {isWhatsLeftExpanded ? <ChecklistItemTree items={document.whatsLeft} prioritizeIncomplete /> : null}
        </section>
      ) : null}

      {document.phases.length > 0 ? (
        <section className="checklist-panel">
          <div className="checklist-panel-header">
            <div>
              <div className="checklist-panel-eyebrow">Execution</div>
              <div className="checklist-panel-title">Phases</div>
            </div>
            <ChecklistSummaryBadge items={document.phases} />
          </div>
          <div className="phase-list">
            {prioritizeIncompleteItems(document.phases).map((phase, index) => (
              <ChecklistPhaseCard key={`${phase.text}-${index}`} item={phase} index={index} />
            ))}
          </div>
        </section>
      ) : null}

      {document.outputs.length > 0 ? (
        <section className="checklist-panel">
          <div className="checklist-panel-header">
            <div>
              <div className="checklist-panel-eyebrow">Deliverables</div>
              <div className="checklist-panel-title">Outputs</div>
            </div>
            <ChecklistSummaryBadge items={document.outputs} />
          </div>
          <ChecklistItemTree items={document.outputs} compact prioritizeIncomplete />
        </section>
      ) : null}

      {document.narrativeSections
        .filter((section) => {
          if (!overviewEntries) {
            return true;
          }
          const normalizedHeading = normalizeChecklistHeading(section.heading);
          return normalizedHeading !== "status" && !normalizedHeading.startsWith("status:");
        })
        .map((section) => (
          <section key={section.heading} className="checklist-panel checklist-markdown-panel">
            <div className="checklist-panel-title">{section.heading}</div>
            <MarkdownContent tab={tab} content={section.body} onOpenMarkdownLink={onOpenMarkdownLink} />
          </section>
        ))}
    </div>
  );
}

function MarkdownContent({
  tab,
  content,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  content: string;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => (
          <button
            type="button"
            className="markdown-link-button"
            onClick={() => onOpenMarkdownLink(href)}
          >
            {children}
          </button>
        ),
        img: ({ src, alt }) => (
          <WorkspaceMarkdownImage baseFilePath={tab.path} src={src} alt={alt} />
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

function ChecklistOverviewBar({
  entries,
}: {
  entries: Array<{ label: string; value: string }>;
}) {
  return (
    <section className="checklist-overview-bar">
      {entries.map((entry, index) => (
        <span key={`${entry.label}-${index}`} className="checklist-overview-chip">
          {entry.label ? <span className="checklist-overview-label">{entry.label}</span> : null}
          <span className="checklist-overview-value">{entry.value}</span>
        </span>
      ))}
    </section>
  );
}

function ChecklistPhaseCard({ item, index }: { item: ParsedChecklistItem; index: number }) {
  const progress = summarizeChecklistItems(item.children.length > 0 ? item.children : [item]);
  const isDone = progress.total > 0 && progress.checked === progress.total;

  return (
    <div className={isDone ? "phase-card done" : "phase-card"}>
      <div className="phase-card-header">
        <div>
          <div className="phase-index">Phase {index + 1}</div>
          <div className="phase-title">{item.text}</div>
        </div>
        <div className="phase-progress-meta">
          <ChecklistSummaryBadge items={item.children.length > 0 ? item.children : [item]} />
        </div>
      </div>
      {item.children.length > 0 ? <ChecklistItemTree items={item.children} prioritizeIncomplete /> : null}
    </div>
  );
}

function ChecklistSummaryBadge({ items }: { items: ParsedChecklistItem[] }) {
  const summary = summarizeChecklistItems(items);
  if (summary.total === 0) {
    return <span className="checklist-summary-badge">Narrative</span>;
  }

  return <span className="checklist-summary-badge">{summary.checked}/{summary.total} done</span>;
}

function ChecklistItemTree({
  items,
  compact = false,
  prioritizeIncomplete = false,
}: {
  items: ParsedChecklistItem[];
  compact?: boolean;
  prioritizeIncomplete?: boolean;
}) {
  const renderedItems = prioritizeIncomplete ? prioritizeIncompleteItems(items) : items;

  return (
    <ul className={compact ? "checklist-item-tree compact" : "checklist-item-tree"}>
      {renderedItems.map((item, index) => {
        const toneClass = item.checked === true ? "done" : item.checked === false ? "todo" : "neutral";
        return (
          <li key={`${item.text}-${index}`} className={item.checked === true ? "checklist-item done" : "checklist-item"}>
            <div className="checklist-item-row">
              <span className={`checklist-check ${toneClass}`}>{item.checked === true ? "✓" : item.checked === false ? "•" : "—"}</span>
              <span className="checklist-item-text">{item.text}</span>
            </div>
            {item.children.length > 0 ? <ChecklistItemTree items={item.children} compact={compact} prioritizeIncomplete={prioritizeIncomplete} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function TaskCockpitPane({
  task,
  checklistPath,
  checklistContent,
  tracePath,
  traceContent,
  isWhatsLeftExpanded,
  onToggleWhatsLeft,
  onOpenMarkdownLink,
  onOpenTaskArtifact,
}: {
  task: TaskSummary | null;
  checklistPath: string;
  checklistContent: string;
  tracePath: string | null;
  traceContent: string | null;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
  onOpenMarkdownLink: (path: string, href: string | undefined) => void;
  onOpenTaskArtifact: (fileName: string) => void;
}) {
  const checklistTab: OpenTab = {
    id: `task-cockpit-checklist:${checklistPath}`,
    path: checklistPath,
    name: "checklist.md",
    content: checklistContent,
    savedContent: checklistContent,
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    source: "task-cockpit",
    isReadOnly: true,
  };
  const traceTab: OpenTab | null = tracePath
    ? {
        id: `task-cockpit-trace:${tracePath}`,
        path: tracePath,
        name: "trace.md",
        content: traceContent ?? "",
        savedContent: traceContent ?? "",
        isDirty: false,
        language: "markdown",
        isMarkdown: true,
        isImage: false,
        imageUrl: null,
        source: "task-cockpit",
        isReadOnly: true,
      }
    : null;
  const structuredChecklist = parseChecklistDocument(checklistContent);
  const structuredTrace = traceContent ? parseTraceDocument(traceContent) : null;

  return (
    <div className="task-cockpit-surface">
      <section className="task-cockpit-header">
        <div className="task-cockpit-title-block">
          <div className="task-cockpit-eyebrow">Selected task cockpit</div>
          <div className="task-cockpit-title">{task ? `${task.id} — ${task.slug}` : "Task cockpit"}</div>
        </div>
        <div className="task-cockpit-actions">
          {task ? <TaskStatusSummary task={task} /> : null}
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("checklist.md")}>☑ Checklist</button>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("plan.md")} disabled={!task?.latestVersion}>📝 Plan</button>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("trace.md")} disabled={!task?.latestVersion}>🕘 Trace</button>
        </div>
      </section>

      <div className="task-cockpit-grid">
        <section className="task-cockpit-column">
          <div className="task-cockpit-column-header">
            <div className="checklist-panel-eyebrow">State</div>
            <div className="checklist-panel-title">Checklist</div>
          </div>
          {structuredChecklist.hasStructuredSurface ? (
            <ChecklistStructuredPane
              tab={checklistTab}
              document={structuredChecklist}
              isWhatsLeftExpanded={isWhatsLeftExpanded}
              onToggleWhatsLeft={onToggleWhatsLeft}
              onOpenMarkdownLink={(href) => onOpenMarkdownLink(checklistPath, href)}
            />
          ) : (
            <div className="markdown-preview">
              <MarkdownContent tab={checklistTab} content={checklistContent} onOpenMarkdownLink={(href) => onOpenMarkdownLink(checklistPath, href)} />
            </div>
          )}
        </section>

        <section className="task-cockpit-column">
          <div className="task-cockpit-column-header">
            <div className="checklist-panel-eyebrow">History</div>
            <div className="checklist-panel-title">Trace</div>
          </div>
          {traceTab && structuredTrace?.hasStructuredSurface ? (
            <TracePreviewPane tab={traceTab} document={structuredTrace} onOpenMarkdownLink={(href) => onOpenMarkdownLink(tracePath!, href)} />
          ) : traceTab ? (
            <div className="markdown-preview">
              <MarkdownContent tab={traceTab} content={traceContent ?? ""} onOpenMarkdownLink={(href) => onOpenMarkdownLink(tracePath!, href)} />
            </div>
          ) : (
            <EmptyState title="Trace unavailable" body="This task has no readable trace artifact yet." />
          )}
        </section>
      </div>
    </div>
  );
}

function TracePreviewPane({
  tab,
  document,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  document: ParsedTraceDocument;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const entries = useMemo(() => buildNewestFirstTraceEntries(document.entries), [document.entries]);

  return (
    <div className="markdown-preview trace-structured-preview">
      <section className="trace-overview-bar">
        <span className="checklist-overview-chip">
          <span className="checklist-overview-label">Trace</span>
          <span className="checklist-overview-value">Newest first</span>
        </span>
        <span className="checklist-overview-chip">
          <span className="checklist-overview-label">Entries</span>
          <span className="checklist-overview-value">{entries.length}</span>
        </span>
      </section>

      {document.intro.trim() ? (
        <section className="checklist-panel checklist-markdown-panel">
          <div className="checklist-panel-title">Overview</div>
          <MarkdownContent tab={tab} content={document.intro} onOpenMarkdownLink={onOpenMarkdownLink} />
        </section>
      ) : null}

      <section className="trace-entry-list">
        {entries.map((entry, index) => (
          <TraceEntryCard
            key={`${entry.heading}-${index}`}
            tab={tab}
            entry={entry}
            isLatest={index === 0}
            onOpenMarkdownLink={onOpenMarkdownLink}
          />
        ))}
      </section>
    </div>
  );
}

function TraceEntryCard({
  tab,
  entry,
  isLatest,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  entry: ParsedTraceEntry;
  isLatest: boolean;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const parsedHeading = parseTraceEntryHeading(entry.heading);

  return (
    <article className="trace-entry-card">
      <div className="trace-entry-header">
        <div>
          <div className="trace-entry-eyebrow">{isLatest ? "Latest entry" : "Trace entry"}</div>
          {parsedHeading.timestamp ? <div className="trace-entry-timestamp">{parsedHeading.timestamp}</div> : null}
          <div className="trace-entry-title">{parsedHeading.note}</div>
        </div>
      </div>
      {entry.body.trim() ? <MarkdownContent tab={tab} content={entry.body} onOpenMarkdownLink={onOpenMarkdownLink} /> : null}
    </article>
  );
}

function WorkspaceMarkdownImage({
  baseFilePath,
  src,
  alt,
}: {
  baseFilePath: string;
  src: string | undefined;
  alt: string | undefined;
}) {
  const resolvedSrc = useMemo(() => resolveMarkdownAssetUrl(baseFilePath, src), [baseFilePath, src]);
  const [assetUrl, setAssetUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (!resolvedSrc) {
      setAssetUrl(null);
      return;
    }

    if (isExternalUrl(resolvedSrc)) {
      setAssetUrl(resolvedSrc);
      return;
    }

    void invoke<string>("read_workspace_asset_data_url", { path: resolvedSrc })
      .then((url) => {
        if (!cancelled) {
          setAssetUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAssetUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [resolvedSrc]);

  return assetUrl ? <img src={assetUrl} alt={alt ?? ""} /> : <span>{alt ?? src ?? ""}</span>;
}

function parseChecklistDocument(content: string): ParsedChecklistDocument {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const sections: ParsedChecklistSection[] = [];
  const introLines: string[] = [];
  let currentHeading: string | null = null;
  let currentBody: string[] = [];

  const flushSection = () => {
    if (currentHeading !== null) {
      sections.push({
        heading: currentHeading,
        body: currentBody.join("\n").trim(),
      });
    }
  };

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch) {
      flushSection();
      currentHeading = headingMatch[1].trim();
      currentBody = [];
      continue;
    }

    if (currentHeading === null) {
      introLines.push(line);
    } else {
      currentBody.push(line);
    }
  }

  flushSection();

  const findSection = (matcher: (normalizedHeading: string) => boolean) =>
    sections.find((section) => matcher(normalizeChecklistHeading(section.heading)));

  const whatsLeftSection = findSection((heading) => heading.includes("what's left") || heading.includes("whats left"));
  const phasesSection = findSection((heading) => heading === "phases");
  const outputsSection = findSection((heading) => heading === "outputs");

  const narrativeSections = sections.filter(
    (section) => section !== whatsLeftSection && section !== phasesSection && section !== outputsSection,
  );

  const whatsLeft = parseChecklistItems(whatsLeftSection?.body ?? "");
  const phases = parseChecklistItems(phasesSection?.body ?? "");
  const outputs = parseChecklistItems(outputsSection?.body ?? "");

  return {
    intro: introLines.join("\n").trim(),
    sections,
    whatsLeft,
    phases,
    outputs,
    narrativeSections,
    hasStructuredSurface: whatsLeft.length > 0 || phases.length > 0 || outputs.length > 0,
  };
}

function normalizeChecklistHeading(heading: string) {
  return heading
    .replace(/[👉✅🟡🔴🔵☑️☑]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function parseChecklistItems(content: string) {
  const lines = content.split("\n");
  const root: ParsedChecklistItem[] = [];
  const stack: Array<{ indent: number; item: ParsedChecklistItem }> = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, "    ");
    const checklistMatch = line.match(/^(\s*)[-*+]\s+\[( |x|X)\]\s+(.*)$/);
    const bulletMatch = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);

    if (checklistMatch || bulletMatch) {
      const indent = (checklistMatch?.[1] ?? bulletMatch?.[1] ?? "").length;
      const text = (checklistMatch?.[3] ?? bulletMatch?.[3] ?? "").trim();
      const checked = checklistMatch ? checklistMatch[2].toLowerCase() === "x" : null;
      const item: ParsedChecklistItem = { text, checked, children: [] };

      while (stack.length > 0 && indent <= stack[stack.length - 1]!.indent) {
        stack.pop();
      }

      if (stack.length === 0) {
        root.push(item);
      } else {
        stack[stack.length - 1]!.item.children.push(item);
      }

      stack.push({ indent, item });
      continue;
    }

    if (line.trim().length === 0) {
      continue;
    }

    const lastItem = stack[stack.length - 1]?.item;
    if (lastItem) {
      lastItem.text = `${lastItem.text} ${line.trim()}`.trim();
    }
  }

  return root;
}

function summarizeChecklistItems(items: ParsedChecklistItem[]) {
  let total = 0;
  let checked = 0;

  const visit = (item: ParsedChecklistItem) => {
    if (item.children.length > 0) {
      item.children.forEach(visit);
      return;
    }

    if (item.checked !== null) {
      total += 1;
      if (item.checked) {
        checked += 1;
      }
    }
  };

  items.forEach(visit);
  return { total, checked };
}

function buildChecklistOverview(document: ParsedChecklistDocument) {
  const lines = [
    ...document.intro.split("\n"),
    ...document.sections.flatMap((section) => {
      const normalizedHeading = normalizeChecklistHeading(section.heading);
      const headingEntries = normalizedHeading.startsWith("status:") || normalizedHeading === "status"
        ? [section.heading]
        : [];
      const bodyEntries = section.body.split("\n");
      return [...headingEntries, ...bodyEntries];
    }),
  ]
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith("←") && !line.startsWith("→") && !line.startsWith("#"));

  const entries = lines
    .filter((line) => !/^(?:[-*+]\s+\[[ xX]\]|[-*+]\s|\d+[.)]\s)/.test(line))
    .map((line) => {
      const boldLabelMatch = line.match(/^\*\*(.+?):\*\*\s*(.+)$/);
      if (boldLabelMatch) {
        return {
          label: boldLabelMatch[1].trim(),
          value: boldLabelMatch[2].trim(),
        };
      }

      const plainLabelMatch = line.match(/^([^:]{2,30}):\s+(.+)$/);
      if (plainLabelMatch) {
        return {
          label: plainLabelMatch[1].trim(),
          value: plainLabelMatch[2].trim(),
        };
      }

      return null;
    })
    .filter((entry): entry is { label: string; value: string } => entry !== null && entry.value.length > 0)
    .filter((entry) => {
      const normalizedLabel = entry.label.toLowerCase();
      return normalizedLabel === "status" || normalizedLabel === "epic" || normalizedLabel === "progress";
    })
    .slice(0, 3);

  return entries.length > 0 ? entries : null;
}

function isChecklistItemComplete(item: ParsedChecklistItem): boolean {
  if (item.children.length > 0) {
    return item.children.every(isChecklistItemComplete);
  }

  return item.checked === true;
}

function prioritizeIncompleteItems(items: ParsedChecklistItem[]) {
  const incomplete = items.filter((item) => !isChecklistItemComplete(item));
  const complete = items.filter((item) => isChecklistItemComplete(item));
  return [...incomplete, ...complete];
}

function parseTraceDocument(content: string): ParsedTraceDocument {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const entries: ParsedTraceEntry[] = [];
  const introLines: string[] = [];
  let currentHeading: string | null = null;
  let currentBody: string[] = [];

  const flushEntry = () => {
    if (currentHeading !== null) {
      entries.push({
        heading: currentHeading,
        body: currentBody.join("\n").trim(),
        sourceIndex: entries.length,
      });
    }
  };

  for (const line of lines) {
    const heading = extractTraceEntryHeading(line);
    if (heading) {
      flushEntry();
      currentHeading = heading;
      currentBody = [];
      continue;
    }

    if (currentHeading === null) {
      introLines.push(line);
    } else {
      currentBody.push(line);
    }
  }

  flushEntry();

  return {
    intro: sanitizeTraceIntro(introLines.join("\n")),
    entries,
    hasStructuredSurface: entries.length > 0,
  };
}

function extractTraceEntryHeading(line: string) {
  const headingMatch = line.match(/^#{2,6}\s+(.+)$/);
  if (!headingMatch) {
    return null;
  }

  const heading = headingMatch[1].trim();
  return isLikelyTraceEntryHeading(heading) ? heading : null;
}

function isLikelyTraceEntryHeading(heading: string) {
  return /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?\s+—\s+.+$/.test(heading);
}

function sanitizeTraceIntro(intro: string) {
  return intro
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith("←") && !trimmed.startsWith("# Trace —");
    })
    .join("\n")
    .trim();
}

function parseTraceEntryHeading(heading: string) {
  const match = heading.match(/^(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)\s+—\s+(.+)$/);
  if (!match) {
    return {
      timestamp: null,
      note: heading,
    };
  }

  return {
    timestamp: match[1],
    note: match[2],
  };
}

function buildNewestFirstTraceEntries(entries: ParsedTraceEntry[]) {
  return [...entries].sort((left, right) => {
    const leftTimestamp = normalizeTraceTimestamp(parseTraceEntryHeading(left.heading).timestamp);
    const rightTimestamp = normalizeTraceTimestamp(parseTraceEntryHeading(right.heading).timestamp);

    if (leftTimestamp && rightTimestamp && leftTimestamp !== rightTimestamp) {
      return rightTimestamp.localeCompare(leftTimestamp);
    }

    if (leftTimestamp && !rightTimestamp) {
      return -1;
    }

    if (!leftTimestamp && rightTimestamp) {
      return 1;
    }

    return right.sourceIndex - left.sourceIndex;
  });
}

function normalizeTraceTimestamp(timestamp: string | null) {
  if (!timestamp) {
    return null;
  }

  return timestamp.length === 10 ? `${timestamp} 00:00` : timestamp;
}

function isChecklistPath(path: string) {
  return path.toLowerCase().endsWith("/checklist.md") || path.toLowerCase() === "checklist.md";
}

function isTracePath(path: string) {
  return path.toLowerCase().endsWith("/trace.md") || path.toLowerCase() === "trace.md";
}

function inferLanguage(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();

  switch (extension) {
    case "ts":
    case "tsx":
      return "typescript";
    case "js":
    case "jsx":
      return "javascript";
    case "json":
      return "json";
    case "md":
      return "markdown";
    case "rs":
      return "rust";
    case "css":
      return "css";
    case "html":
      return "html";
    case "yml":
    case "yaml":
      return "yaml";
    default:
      return "plaintext";
  }
}

function joinPath(parent: string, child: string) {
  return parent.endsWith("/") ? `${parent}${child}` : `${parent}/${child}`;
}

function dirnamePath(path: string) {
  const trimmed = path.replace(/\/$/, "");
  const lastSlashIndex = trimmed.lastIndexOf("/");
  return lastSlashIndex > 0 ? trimmed.slice(0, lastSlashIndex) : trimmed;
}

function isImagePath(path: string) {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"].includes(extension);
}

function isTextPreviewPath(path: string) {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  const extension = name.includes(".") ? name.split(".").pop()?.toLowerCase() ?? "" : "";

  if ([
    "dockerfile",
    "makefile",
    "readme",
    "license",
    "procfile",
    ".gitignore",
    ".gitattributes",
    ".gitmodules",
    ".editorconfig",
    ".npmrc",
    ".nvmrc",
    ".prettierignore",
    ".prettierrc",
    ".prettierrc.json",
    ".prettierrc.js",
    ".eslintrc",
    ".eslintrc.js",
    ".eslintrc.cjs",
    ".eslintrc.json",
    ".env",
  ].includes(name)) {
    return true;
  }

  if (name.startsWith(".env.")) {
    return true;
  }

  return [
    "md",
    "txt",
    "log",
    "js",
    "jsx",
    "ts",
    "tsx",
    "mjs",
    "cjs",
    "json",
    "jsonc",
    "rs",
    "css",
    "scss",
    "sass",
    "less",
    "html",
    "htm",
    "xml",
    "svg",
    "yml",
    "yaml",
    "toml",
    "ini",
    "conf",
    "cfg",
    "sh",
    "bash",
    "zsh",
    "fish",
    "sql",
    "graphql",
    "gql",
    "py",
    "java",
    "kt",
    "kts",
    "go",
    "rb",
    "php",
    "c",
    "h",
    "cc",
    "cpp",
    "cxx",
    "hpp",
    "swift",
    "gradle",
    "properties",
    "csv",
    "lock",
  ].includes(extension);
}

function isExternalUrl(value: string) {
  return /^https?:\/\//i.test(value);
}

function normalizePath(path: string) {
  const isAbsolute = path.startsWith("/");
  const segments = path.split("/");
  const normalized: string[] = [];

  for (const segment of segments) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === "..") {
      normalized.pop();
      continue;
    }
    normalized.push(segment);
  }

  return `${isAbsolute ? "/" : ""}${normalized.join("/")}`;
}

function resolveMarkdownPath(baseFilePath: string, target: string | null | undefined) {
  const href = target?.trim();
  if (!href || href.startsWith("#") || isExternalUrl(href)) {
    return href ?? null;
  }

  const [pathWithoutHash] = href.split("#");
  const [pathWithoutQuery] = pathWithoutHash.split("?");
  if (!pathWithoutQuery) {
    return null;
  }

  if (pathWithoutQuery.startsWith("/")) {
    return normalizePath(pathWithoutQuery);
  }

  return normalizePath(joinPath(dirnamePath(baseFilePath), pathWithoutQuery));
}

function resolveMarkdownAssetUrl(baseFilePath: string, target: string | null | undefined) {
  const resolvedPath = resolveMarkdownPath(baseFilePath, target);
  if (!resolvedPath) {
    return null;
  }

  return resolvedPath;
}

function normalizeNewFileName(name: string | null | undefined, extension: "md" | "txt") {
  const trimmed = name?.trim();
  if (!trimmed) {
    return null;
  }

  return trimmed.toLowerCase().endsWith(`.${extension}`) ? trimmed : `${trimmed}.${extension}`;
}

function buildTabId(path: string, source: OpenSource) {
  return `${source}:${path}`;
}

function isOngoingEpic(epic: EpicSummary) {
  const status = epic.statusText?.toLowerCase() ?? "";
  return status.includes("ongoing") || status.startsWith("🔵 active");
}

function isCompletedEpic(epic: EpicSummary) {
  const status = epic.statusText?.toLowerCase() ?? "";
  return status.startsWith("✅") || status.includes("done") || status.startsWith("❌") || status.includes("cancelled");
}

function filterVisibleTasks(tasks: TaskSummary[], hideDone: boolean) {
  return hideDone ? tasks.filter((task) => !isDoneTask(task)) : tasks;
}

function groupTasksByStatus(tasks: TaskSummary[]) {
  return {
    todo: tasks.filter(isTodoTask),
    active: tasks.filter(isActiveTask),
    done: tasks.filter(isDoneTask),
  };
}

function computeEpicProgressPercent(tasks: TaskSummary[]) {
  if (tasks.length === 0) {
    return 0;
  }

  const total = tasks.reduce((sum, task) => sum + normalizeTaskProgressPercent(task), 0);
  return Math.round(total / tasks.length);
}

function normalizeTaskProgressPercent(task: TaskSummary) {
  if (typeof task.progressPercent === "number") {
    return task.progressPercent;
  }
  if (isDoneTask(task)) {
    return 100;
  }
  if (isActiveTask(task)) {
    return 50;
  }
  return 0;
}

function isTodoTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return !status || status.startsWith("🔴") || status.startsWith("🔵") || status.includes("todo") || status.includes("proposed");
}

function isActiveTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return status.startsWith("🟡") || status.includes("in progress") || status.includes("active") || status.includes("blocked");
}

function isDoneTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return status.startsWith("✅") || status.includes("done") || status.startsWith("❌") || status.includes("cancelled");
}

function compactStatus(statusText: string | null) {
  if (!statusText) {
    return "Unknown";
  }

  if (statusText.startsWith("✅")) {
    return "Done";
  }
  if (statusText.startsWith("🟡")) {
    return "Active";
  }
  if (statusText.startsWith("🔴")) {
    return "Todo";
  }
  if (statusText.startsWith("🔵")) {
    return "Proposed";
  }

  return statusText;
}

function statusToneClass(statusText: string | null) {
  if (!statusText) {
    return "neutral";
  }
  if (statusText.startsWith("✅")) {
    return "done";
  }
  if (statusText.startsWith("🟡")) {
    return "active";
  }
  if (statusText.startsWith("🔴")) {
    return "todo";
  }
  if (statusText.startsWith("🔵")) {
    return "proposed";
  }

  return "neutral";
}

function resolveTerminalCwd(
  workspaceRoot: string | null,
  _activeFilePath: string | null,
  _selectedTaskPath: string | null,
) {
  return workspaceRoot;
}

function isNewGitStatus(status: string) {
  return status === "??" || status.includes("A");
}

function buildProjectTree(
  entries: FileTreeEntry[],
  directoryEntries: Record<string, FileTreeEntry[]>,
): ProjectTreeNode[] {
  return entries.map((entry) => ({
    id: entry.path,
    name: entry.name,
    path: entry.path,
    isDirectory: entry.isDirectory,
    isFile: entry.isFile,
    children: entry.isDirectory ? buildProjectTree(directoryEntries[entry.path] ?? [], directoryEntries) : [],
  }));
}

function findProjectTreeNode(data: ProjectTreeNode[], id: string): ProjectTreeNode | null {
  for (const node of data) {
    if (node.id === id) {
      return node;
    }

    const childMatch = findProjectTreeNode(node.children, id);
    if (childMatch) {
      return childMatch;
    }
  }

  return null;
}

function formatTerminalSessionLabel(sessionId: number) {
  return `Session ${sessionId}`;
}

function buildAncestorPaths(rootPath: string, targetPath: string) {
  if (!targetPath.startsWith(rootPath)) {
    return [rootPath];
  }

  const relativePath = targetPath.slice(rootPath.length).replace(/^\//, "");
  if (!relativePath) {
    return [rootPath];
  }

  const segments = relativePath.split("/").filter(Boolean);
  const ancestors = [rootPath];
  let currentPath = rootPath;

  for (const segment of segments) {
    currentPath = joinPath(currentPath, segment);
    ancestors.push(currentPath);
  }

  return ancestors;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function findTaskForPath(summary: WorkspaceSummary, taskPath: string) {
  for (const epic of summary.epics) {
    const task = epic.tasks.find((item) => item.path === taskPath);
    if (task) {
      return { epic, task };
    }
  }

  return null;
}

function resolveHarnessOpenSource(workspace: WorkspaceSummary | null, path: string): OpenSource {
  if (!workspace) {
    return "project";
  }

  for (const epic of workspace.epics) {
    for (const task of epic.tasks) {
      const latestVersion = task.latestVersion ? joinPath(task.path, task.latestVersion) : null;
      const isTaskArtifact =
        path === joinPath(task.path, "checklist.md") ||
        (latestVersion !== null &&
          (path === joinPath(latestVersion, "plan.md") || path === joinPath(latestVersion, "trace.md")));

      if (isTaskArtifact) {
        return "task-artifact";
      }
    }
  }

  return "project";
}

function upsertHarnessSessionCandidate(
  sessions: HarnessSessionCandidate[],
  id: string,
  label: string | null,
  note: string | null,
) {
  const normalizedLabel = formatHarnessSessionLabel(id, label);
  const nextSession: HarnessSessionCandidate = {
    id,
    label: normalizedLabel,
    lastNote: note,
    lastSeenAt: Date.now(),
  };
  const filtered = sessions.filter((session) => session.id !== id);
  return [nextSession, ...filtered].slice(0, 6);
}

function formatHarnessSessionLabel(id: string, label: string | null) {
  const raw = (label && label.trim().length > 0 ? label.trim() : id).replace(/\\/g, "/");
  const segments = raw.split("/").filter(Boolean);
  const base = segments[segments.length - 1] ?? raw;
  const withoutExtension = base.replace(/\.jsonl$/i, "");
  const timestampMatch = withoutExtension.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-\d+)?Z?_/);

  if (timestampMatch) {
    const [, , month, day, hour, minute] = timestampMatch;
    return `pi ${month}-${day} ${hour}:${minute}`;
  }

  if (withoutExtension.startsWith("pi:pid:")) {
    return `pi ${withoutExtension.slice("pi:pid:".length)}`;
  }

  if (withoutExtension.startsWith("claude:")) {
    return withoutExtension.replace(/^claude:/, "Claude ");
  }

  return withoutExtension.length > 32 ? `${withoutExtension.slice(0, 29)}…` : withoutExtension;
}

function readStoredBoolean(key: string, fallback: boolean) {
  const value = localStorage.getItem(key);
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  return fallback;
}

function readStoredNumber(key: string, fallback: number) {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function readStoredSidebarView(): SidebarView {
  const stored = localStorage.getItem(SIDEBAR_VIEW_STORAGE_KEY);
  return stored === "project" || stored === "tasks" || stored === "diff" ? stored : "tasks";
}

async function restoreWindowBounds() {
  const stored = localStorage.getItem(WINDOW_BOUNDS_STORAGE_KEY);
  if (!stored) {
    return;
  }

  try {
    const bounds = JSON.parse(stored) as {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      isMaximized?: boolean;
      isFullscreen?: boolean;
    };
    if (
      typeof bounds.x !== "number"
      || typeof bounds.y !== "number"
      || typeof bounds.width !== "number"
      || typeof bounds.height !== "number"
    ) {
      return;
    }

    const appWindow = getCurrentWindow();
    await appWindow.setSize(new PhysicalSize(bounds.width, bounds.height));
    await appWindow.setPosition(new PhysicalPosition(bounds.x, bounds.y));

    window.setTimeout(() => {
      void (async () => {
        if (bounds.isMaximized) {
          await appWindow.maximize();
        }
        if (bounds.isFullscreen) {
          await appWindow.setFullscreen(true);
        }
      })();
    }, 80);
  } catch {
    // ignore invalid persisted window state
  }
}

function resolveInitialTaskSelection(summary: WorkspaceSummary) {
  const storedTaskPath = localStorage.getItem(SELECTED_TASK_STORAGE_KEY);

  const epicFromTask = storedTaskPath
    ? summary.epics.find((epic) => epic.tasks.some((task) => task.path === storedTaskPath)) ?? null
    : null;

  if (epicFromTask) {
    return {
      epicId: epicFromTask.id,
      browsedTaskPath: storedTaskPath,
    };
  }

  return {
    epicId: null,
    browsedTaskPath: null,
  };
}

export default App;
