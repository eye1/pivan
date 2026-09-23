import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { FileSearchResult } from "../../../types";
import { searchWorkspaceFiles } from "../../../services/workspace";
import { useAppDispatch } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { formatError } from "../../../lib/format";

export function useFileSearch({ enabled }: { enabled: boolean }) {
  const [isFileSearchVisible, setIsFileSearchVisibleInner] = useState(false);
  const [fileSearchQuery, setFileSearchQueryInner] = useState("");
  const [fileSearchResults, setFileSearchResults] = useState<FileSearchResult[]>([]);
  const [isSearchingFiles, setIsSearchingFiles] = useState(false);

  const dispatch = useAppDispatch();
  const debounceTimerRef = useRef<number | null>(null);
  const searchGenRef = useRef(0);
  const enabledRef = useRef(enabled);
  const visibleRef = useRef(isFileSearchVisible);
  const queryRef = useRef(fileSearchQuery);

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const invalidatePendingFileSearch = useCallback(() => {
    searchGenRef.current += 1;
    clearDebounceTimer();
  }, [clearDebounceTimer]);

  const clearFileSearchState = useCallback(() => {
    setFileSearchResults([]);
    setIsSearchingFiles(false);
  }, []);

  const cancelPendingFileSearch = useCallback(() => {
    invalidatePendingFileSearch();
    clearFileSearchState();
  }, [clearFileSearchState, invalidatePendingFileSearch]);

  const isCurrentFileSearch = useCallback((gen: number, trimmedQuery: string) => {
    return (
      searchGenRef.current === gen &&
      enabledRef.current &&
      visibleRef.current &&
      queryRef.current.trim() === trimmedQuery
    );
  }, []);

  // Sync refs in effects — allowed by react-hooks/refs (refs accessed outside render)
  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) {
      invalidatePendingFileSearch();
      void Promise.resolve().then(() => {
        if (!enabledRef.current) {
          clearFileSearchState();
        }
      });
    }
  }, [clearFileSearchState, enabled, invalidatePendingFileSearch]);
  useEffect(() => {
    visibleRef.current = isFileSearchVisible;
  });
  useEffect(() => {
    queryRef.current = fileSearchQuery;
  });

  const setIsFileSearchVisible: Dispatch<SetStateAction<boolean>> = useCallback(
    (value: SetStateAction<boolean>) => {
      const nextVisible = typeof value === "function" ? value(visibleRef.current) : value;
      visibleRef.current = nextVisible;
      setIsFileSearchVisibleInner(nextVisible);
      if (!nextVisible) {
        cancelPendingFileSearch();
      }
    },
    [cancelPendingFileSearch],
  );

  const setFileSearchQuery: Dispatch<SetStateAction<string>> = useCallback(
    (value: SetStateAction<string>) => {
      const query = typeof value === "function" ? value(queryRef.current) : value;
      queryRef.current = query;
      setFileSearchQueryInner(query);
      clearDebounceTimer();
      const trimmed = query.trim();
      if (!trimmed) {
        cancelPendingFileSearch();
        return;
      }
      const gen = ++searchGenRef.current;
      debounceTimerRef.current = window.setTimeout(() => {
        // Gate checks run inside the callback so refs have been synced by effects
        if (!isCurrentFileSearch(gen, trimmed)) {
          if (searchGenRef.current === gen) {
            cancelPendingFileSearch();
          }
          return;
        }
        setIsSearchingFiles(true);
        void searchWorkspaceFiles(trimmed, 120)
          .then((results) => {
            if (!isCurrentFileSearch(gen, trimmed)) return;
            setFileSearchResults(results);
            dispatch(workspaceErrorSet(null));
          })
          .catch((error) => {
            if (!isCurrentFileSearch(gen, trimmed)) return;
            dispatch(workspaceErrorSet(formatError(error, "search files")));
            setFileSearchResults([]);
          })
          .finally(() => {
            if (isCurrentFileSearch(gen, trimmed)) setIsSearchingFiles(false);
          });
      }, 160);
    },
    [cancelPendingFileSearch, clearDebounceTimer, dispatch, isCurrentFileSearch],
  );

  return {
    isFileSearchVisible,
    setIsFileSearchVisible,
    fileSearchQuery,
    setFileSearchQuery,
    fileSearchResults,
    isSearchingFiles,
  };
}
