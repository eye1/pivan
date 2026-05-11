import { useEffect, useState } from "react";
import type { FileSearchResult } from "../types";
import { searchWorkspaceFiles } from "../services/workspace";
import { useAppDispatch } from "../store/hooks";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { formatError } from "../lib/formatError";

export function useFileSearch({ enabled }: { enabled: boolean }) {
  const [isFileSearchVisible, setIsFileSearchVisible] = useState(false);
  const [fileSearchQuery, setFileSearchQuery] = useState("");
  const [fileSearchResults, setFileSearchResults] = useState<FileSearchResult[]>([]);
  const [isSearchingFiles, setIsSearchingFiles] = useState(false);

  const dispatch = useAppDispatch();

  useEffect(() => {
    const query = fileSearchQuery.trim();
    if (!enabled || !isFileSearchVisible || !query) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFileSearchResults([]);
      setIsSearchingFiles(false);
      return;
    }

    let cancelled = false;
    const timeoutId = window.setTimeout(() => {
      setIsSearchingFiles(true);
      void searchWorkspaceFiles(query, 120)
        .then((results) => {
          if (!cancelled) {
            setFileSearchResults(results);
            dispatch(workspaceErrorSet(null));
          }
        })
        .catch((error) => {
          if (!cancelled) {
            dispatch(workspaceErrorSet(formatError(error, "search files")));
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
  }, [enabled, isFileSearchVisible, fileSearchQuery, dispatch]);

  return {
    isFileSearchVisible,
    setIsFileSearchVisible,
    fileSearchQuery,
    setFileSearchQuery,
    fileSearchResults,
    setFileSearchResults,
    isSearchingFiles,
  };
}
