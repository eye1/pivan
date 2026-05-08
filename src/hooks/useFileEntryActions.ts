import { useState, type Dispatch, type SetStateAction } from "react";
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
// The caller provides callbacks for project tree refresh and directory loading.
// ---------------------------------------------------------------------------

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
  const [createEntryRequest, setCreateEntryRequest] = useState<CreateEntryRequest | null>(null);
  const [deleteEntryRequest, setDeleteEntryRequest] = useState<DeleteEntryRequest | null>(null);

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
        const createdPath = await createWorkspaceDirectory(parentPath, trimmedValue);
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) => (current.includes(parentPath) ? current : [...current, parentPath]));
        projectTreeRef.current?.open(parentPath);
        projectTreeRef.current?.select(createdPath, { focus: false });
      } else {
        const normalizedName = normalizeNewFileName(trimmedValue, kind);
        if (!normalizedName) { setWorkspaceError(`Please enter a .${kind} file name.`); return; }
        const createdPath = await createWorkspaceFile(parentPath, normalizedName, "");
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
      await deleteWorkspaceEntry(targetPath);
      await ensureDirectoryLoaded(parentPath, true);
      setOpenTabs((current) => {
        const nextTabs = current.filter((tab) => tab.path !== targetPath && !tab.path.startsWith(`${targetPath}/`));
        if (activeTabId && !nextTabs.some((tab) => tab.id === activeTabId)) {
          setActiveTabId(nextTabs[nextTabs.length - 1]?.id ?? null);
        }
        return nextTabs;
      });
      if (selectedDiffPath && (selectedDiffPath === targetPath || selectedDiffPath.startsWith(`${targetPath}/`))) {
        setSelectedDiffPath(null);
      }
      setWorkspaceError(null);
      setDeleteEntryRequest(null);
    } catch (error) {
      setWorkspaceError(`Failed to delete ${kind === "directory" ? "folder" : "file"} ${targetPath}: ${error instanceof Error ? error.message : String(error)}`);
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
