import { useReducer, useMemo, useCallback, type SetStateAction } from "react";
import type { CreateEntryRequest, DeleteEntryRequest } from "../types";
import { normalizeNewFileName } from "../parsers";
import {
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
} from "../services/workspace";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { tabClosed } from "../store/slices/tabsSlice";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { selectOpenTabs } from "../store/selectors/tabsSelectors";

// ---------------------------------------------------------------------------
// useFileEntryActions — workspace file/directory CRUD extracted from App.tsx
//
// Manages create/delete entry requests, submission, and workspace-error state.
// Uses a single useReducer for the mutually-exclusive create/delete modal state.
// Tab lifecycle operations now go through Redux directly (V2.2).
// ---------------------------------------------------------------------------

type EntryModalState =
  | { kind: "none" }
  | { kind: "create"; request: CreateEntryRequest }
  | { kind: "delete"; request: DeleteEntryRequest };

type EntryModalAction =
  | { type: "open-create"; request: CreateEntryRequest }
  | { type: "open-delete"; request: DeleteEntryRequest }
  | { type: "update-create-value"; value: string }
  | { type: "close" };

function entryModalReducer(state: EntryModalState, action: EntryModalAction): EntryModalState {
  switch (action.type) {
    case "open-create":
      return { kind: "create", request: action.request };
    case "open-delete":
      return { kind: "delete", request: action.request };
    case "update-create-value":
      if (state.kind !== "create") return state;
      return { kind: "create", request: { ...state.request, value: action.value } };
    case "close":
      return { kind: "none" };
  }
}

export function useFileEntryActions({
  activeTabId,
  setActiveTabId,
  selectedDiffPath,
  setSelectedDiffPath,
  ensureDirectoryLoaded,
  setExpandedPaths,
  projectTreeRef,
  openFile,
}: {
  activeTabId: string | null;
  setActiveTabId: (id: string | null) => void;
  selectedDiffPath: string | null;
  setSelectedDiffPath: (path: string | null) => void;
  ensureDirectoryLoaded: (path: string, force?: boolean, silent?: boolean) => Promise<unknown>;
  setExpandedPaths: React.Dispatch<React.SetStateAction<string[]>>;
  projectTreeRef: React.RefObject<{ open: (id: string) => void; select: (id: string, opts?: { focus?: boolean }) => void } | null>;
  openFile: (path: string, source: "project" | "task-artifact" | "task-cockpit") => Promise<void>;
}) {
  const appDispatch = useAppDispatch();
  const appTabs = useAppSelector(selectOpenTabs);
  const [modalState, modalDispatch] = useReducer(entryModalReducer, { kind: "none" });

  const createEntryRequest: CreateEntryRequest | null = useMemo(
    () => (modalState.kind === "create" ? modalState.request : null),
    [modalState],
  );

  const deleteEntryRequest: DeleteEntryRequest | null = useMemo(
    () => (modalState.kind === "delete" ? modalState.request : null),
    [modalState],
  );

  // Backward-compatible setters for App.tsx
  const setCreateEntryRequest = useCallback(
    (next: SetStateAction<CreateEntryRequest | null>) => {
      if (typeof next === "function") {
        const resolved = next(createEntryRequest);
        if (resolved) {
          modalDispatch({ type: "open-create", request: resolved });
        } else {
          modalDispatch({ type: "close" });
        }
      } else if (next) {
        modalDispatch({ type: "open-create", request: next });
      } else {
        modalDispatch({ type: "close" });
      }
    },
    [createEntryRequest],
  );

  const setDeleteEntryRequest = useCallback(
    (next: SetStateAction<DeleteEntryRequest | null>) => {
      if (typeof next === "function") {
        const resolved = next(deleteEntryRequest);
        if (resolved) {
          modalDispatch({ type: "open-delete", request: resolved });
        } else {
          modalDispatch({ type: "close" });
        }
      } else if (next) {
        modalDispatch({ type: "open-delete", request: next });
      } else {
        modalDispatch({ type: "close" });
      }
    },
    [deleteEntryRequest],
  );

  function createDirectoryInProjectTree(parentPath: string) {
    modalDispatch({ type: "open-create", request: { parentPath, kind: "directory", value: "" } });
  }

  function createFileInProjectTree(parentPath: string, extension: "md" | "txt") {
    modalDispatch({
      type: "open-create",
      request: { parentPath, kind: extension, value: extension === "md" ? "notes.md" : "notes.txt" },
    });
  }

  async function submitCreateEntryRequest() {
    if (!createEntryRequest) return;
    const { parentPath, kind, value } = createEntryRequest;
    const trimmedValue = value.trim();
    if (!trimmedValue) {
      appDispatch(workspaceErrorSet(`Please enter a ${kind === "directory" ? "folder" : `.${kind} file`} name.`));
      return;
    }
    try {
      if (kind === "directory") {
        const createdPath = await createWorkspaceDirectory(parentPath, trimmedValue);
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) =>
          current.includes(parentPath) ? current : [...current, parentPath],
        );
        projectTreeRef.current?.open(parentPath);
        projectTreeRef.current?.select(createdPath, { focus: false });
      } else {
        const normalizedName = normalizeNewFileName(trimmedValue, kind);
        if (!normalizedName) {
          appDispatch(workspaceErrorSet(`Please enter a .${kind} file name.`));
          return;
        }
        const createdPath = await createWorkspaceFile(parentPath, normalizedName, "");
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) =>
          current.includes(parentPath) ? current : [...current, parentPath],
        );
        projectTreeRef.current?.open(parentPath);
        await openFile(createdPath, "project");
      }
      appDispatch(workspaceErrorSet(null));
      modalDispatch({ type: "close" });
    } catch (error) {
      appDispatch(workspaceErrorSet(
        kind === "directory"
          ? `Failed to create folder in ${parentPath}: ${error instanceof Error ? error.message : String(error)}`
          : `Failed to create .${kind} file in ${parentPath}: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  }

  async function submitDeleteEntryRequest() {
    if (!deleteEntryRequest) return;
    const { parentPath, targetPath, kind } = deleteEntryRequest;
    try {
      await deleteWorkspaceEntry(targetPath);
      await ensureDirectoryLoaded(parentPath, true);
      const tabsToClose = appTabs.filter(
        (tab) => tab.path === targetPath || tab.path.startsWith(`${targetPath}/`),
      );
      const closedIds = new Set(tabsToClose.map((t) => t.id));
      for (const tab of tabsToClose) {
        appDispatch(tabClosed(tab.id));
      }
      if (activeTabId && closedIds.has(activeTabId)) {
        const remaining = appTabs.filter((t) => !closedIds.has(t.id));
        setActiveTabId(remaining[remaining.length - 1]?.id ?? null);
      }
      if (
        selectedDiffPath &&
        (selectedDiffPath === targetPath || selectedDiffPath.startsWith(`${targetPath}/`))
      ) {
        setSelectedDiffPath(null);
      }
      appDispatch(workspaceErrorSet(null));
      modalDispatch({ type: "close" });
    } catch (error) {
      appDispatch(workspaceErrorSet(
        `Failed to delete ${kind === "directory" ? "folder" : "file"} ${targetPath}: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  }

  return {
    createEntryRequest,
    setCreateEntryRequest,
    deleteEntryRequest,
    setDeleteEntryRequest,
    createDirectoryInProjectTree,
    createFileInProjectTree,
    submitCreateEntryRequest,
    submitDeleteEntryRequest,
  };
}
