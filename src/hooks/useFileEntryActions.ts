import { useReducer, useMemo, useCallback, type Dispatch, type SetStateAction } from "react";
import type { CreateEntryRequest, DeleteEntryRequest, OpenTab } from "../types";
import { normalizeNewFileName } from "../parsers";
import {
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
} from "../services/workspace";

// ---------------------------------------------------------------------------
// useFileEntryActions — workspace file/directory CRUD extracted from App.tsx
//
// Manages create/delete entry requests, submission, and workspace-error state.
// Uses a single useReducer for the mutually-exclusive create/delete modal state.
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
  setWorkspaceError,
  activeTabId,
  setActiveTabId,
  setOpenTabs,
  selectedDiffPath,
  setSelectedDiffPath,
  ensureDirectoryLoaded,
  setExpandedPaths,
  projectTreeRef,
  openFile,
}: {
  workspaceError: string | null;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  activeTabId: string | null;
  setActiveTabId: Dispatch<SetStateAction<string | null>>;
  setOpenTabs: Dispatch<SetStateAction<OpenTab[]>>;
  selectedDiffPath: string | null;
  setSelectedDiffPath: Dispatch<SetStateAction<string | null>>;
  ensureDirectoryLoaded: (path: string, force?: boolean) => Promise<void>;
  setExpandedPaths: Dispatch<SetStateAction<string[]>>;
  projectTreeRef: React.RefObject<{ open: (id: string) => void; select: (id: string, opts?: { focus?: boolean }) => void } | null>;
  openFile: (path: string, source: "project" | "task-artifact" | "task-cockpit") => Promise<void>;
}) {
  const [modalState, dispatch] = useReducer(entryModalReducer, { kind: "none" });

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
          dispatch({ type: "open-create", request: resolved });
        } else {
          dispatch({ type: "close" });
        }
      } else if (next) {
        dispatch({ type: "open-create", request: next });
      } else {
        dispatch({ type: "close" });
      }
    },
    [createEntryRequest],
  );

  const setDeleteEntryRequest = useCallback(
    (next: SetStateAction<DeleteEntryRequest | null>) => {
      if (typeof next === "function") {
        const resolved = next(deleteEntryRequest);
        if (resolved) {
          dispatch({ type: "open-delete", request: resolved });
        } else {
          dispatch({ type: "close" });
        }
      } else if (next) {
        dispatch({ type: "open-delete", request: next });
      } else {
        dispatch({ type: "close" });
      }
    },
    [deleteEntryRequest],
  );

  function createDirectoryInProjectTree(parentPath: string) {
    dispatch({ type: "open-create", request: { parentPath, kind: "directory", value: "" } });
  }

  function createFileInProjectTree(parentPath: string, extension: "md" | "txt") {
    dispatch({
      type: "open-create",
      request: { parentPath, kind: extension, value: extension === "md" ? "notes.md" : "notes.txt" },
    });
  }

  async function submitCreateEntryRequest() {
    if (!createEntryRequest) return;
    const { parentPath, kind, value } = createEntryRequest;
    const trimmedValue = value.trim();
    if (!trimmedValue) {
      setWorkspaceError(`Please enter a ${kind === "directory" ? "folder" : `.${kind} file`} name.`);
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
          setWorkspaceError(`Please enter a .${kind} file name.`);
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
      setWorkspaceError(null);
      dispatch({ type: "close" });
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
      await deleteWorkspaceEntry(targetPath);
      await ensureDirectoryLoaded(parentPath, true);
      setOpenTabs((current) => {
        const nextTabs = current.filter(
          (tab) => tab.path !== targetPath && !tab.path.startsWith(`${targetPath}/`),
        );
        if (activeTabId && !nextTabs.some((tab) => tab.id === activeTabId)) {
          setActiveTabId(nextTabs[nextTabs.length - 1]?.id ?? null);
        }
        return nextTabs;
      });
      if (
        selectedDiffPath &&
        (selectedDiffPath === targetPath || selectedDiffPath.startsWith(`${targetPath}/`))
      ) {
        setSelectedDiffPath(null);
      }
      setWorkspaceError(null);
      dispatch({ type: "close" });
    } catch (error) {
      setWorkspaceError(
        `Failed to delete ${kind === "directory" ? "folder" : "file"} ${targetPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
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
