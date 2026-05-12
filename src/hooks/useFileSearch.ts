import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { FileSearchResult } from "../types";
import { searchWorkspaceFiles } from "../services/workspace";
import { useAppDispatch } from "../store/hooks";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { formatError } from "../lib/formatError";

export function useFileSearch({ enabled }: { enabled: boolean }) {
  const [isFileSearchVisible, setIsFileSearchVisible] = useState(false);
  const [fileSearchQuery, setFileSearchQueryInner] = useState("");
  const [fileSearchResults, setFileSearchResults] = useState<FileSearchResult[]>([]);
  const [isSearchingFiles, setIsSearchingFiles] = useState(false);

  const dispatch = useAppDispatch();
  const debounceTimerRef = useRef<number | null>(null);
  const searchGenRef = useRef(0);
  const enabledRef = useRef(enabled);
  const visibleRef = useRef(isFileSearchVisible);
  const queryRef = useRef(fileSearchQuery);

  // Sync refs in effects — allowed by react-hooks/refs (refs accessed outside render)
  useEffect(() => {
    enabledRef.current = enabled;
  });
  useEffect(() => {
    visibleRef.current = isFileSearchVisible;
  });
  useEffect(() => {
    queryRef.current = fileSearchQuery;
  });

  const setFileSearchQuery: Dispatch<SetStateAction<string>> = useCallback(
    (value: SetStateAction<string>) => {
      const query = typeof value === "function" ? value(queryRef.current) : value;
      setFileSearchQueryInner(query);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const trimmed = query.trim();
      if (!trimmed) {
        setFileSearchResults([]);
        setIsSearchingFiles(false);
        return;
      }
      const gen = ++searchGenRef.current;
      debounceTimerRef.current = window.setTimeout(() => {
        // Gate checks run inside the callback so refs have been synced by effects
        if (!enabledRef.current || !visibleRef.current) {
          if (searchGenRef.current === gen) {
            setFileSearchResults([]);
            setIsSearchingFiles(false);
          }
          return;
        }
        setIsSearchingFiles(true);
        void searchWorkspaceFiles(trimmed, 120)
          .then((results) => {
            if (searchGenRef.current !== gen) return;
            setFileSearchResults(results);
            dispatch(workspaceErrorSet(null));
          })
          .catch((error) => {
            if (searchGenRef.current !== gen) return;
            dispatch(workspaceErrorSet(formatError(error, "search files")));
            setFileSearchResults([]);
          })
          .finally(() => {
            if (searchGenRef.current === gen) setIsSearchingFiles(false);
          });
      }, 160);
    },
    [dispatch],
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
