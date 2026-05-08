import { useEffect, useRef, useCallback } from "react";
import type { OpenTab } from "../types";
import { writeWorkspaceFile } from "../services/workspace";

export function useAutosave({
  openTabs,
  setOpenTabs,
  activeTab,
  setWorkspaceError,
}: {
  openTabs: OpenTab[];
  setOpenTabs: React.Dispatch<React.SetStateAction<OpenTab[]>>;
  activeTab: OpenTab | null;
  setWorkspaceError: (error: string | null) => void;
}) {
  const autosaveTimeoutsRef = useRef<Record<string, number>>({});

  // Autosave dirty tabs after debounce
  useEffect(() => {
    const liveTabIds = new Set(openTabs.map((tab) => tab.id));

    // Clean up timeouts for tabs that were closed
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

  // Cleanup all timeouts on unmount
  useEffect(() => {
    return () => {
      Object.values(autosaveTimeoutsRef.current).forEach((timeoutId) =>
        window.clearTimeout(timeoutId),
      );
      autosaveTimeoutsRef.current = {};
    };
  }, []);

  async function saveTabContent(tabId: string, path: string, content: string) {
    try {
      await writeWorkspaceFile(path, content);
      setOpenTabs((current) =>
        current.map((tab) =>
          tab.id === tabId
            ? { ...tab, savedContent: content, isDirty: tab.content !== content }
            : tab,
        ),
      );
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(
        `Failed to save file ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const handleEditorChange = useCallback(
    (value: string | undefined) => {
      if (!activeTab || activeTab.isReadOnly) return;
      const nextContent = value ?? "";
      setOpenTabs((current) =>
        current.map((tab) =>
          tab.id === activeTab.id
            ? { ...tab, content: nextContent, isDirty: nextContent !== tab.savedContent }
            : tab,
        ),
      );
    },
    [activeTab, setOpenTabs],
  );

  return { handleEditorChange, saveTabContent };
}
