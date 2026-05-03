import { useEffect, useState } from "react";
import type { FileSearchResult } from "../types";
import { searchWorkspaceFiles } from "../services/workspace";

export function useFileSearch({
  enabled,
  onError,
}: {
  enabled: boolean;
  onError?: (message: string | null) => void;
}) {
  const [isFileSearchVisible, setIsFileSearchVisible] = useState(false);
  const [fileSearchQuery, setFileSearchQuery] = useState("");
  const [fileSearchResults, setFileSearchResults] = useState<FileSearchResult[]>([]);
  const [isSearchingFiles, setIsSearchingFiles] = useState(false);

  useEffect(() => {
    const query = fileSearchQuery.trim();
    if (!enabled || !isFileSearchVisible || !query) {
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
            onError?.(null);
          }
        })
        .catch((error) => {
          if (!cancelled) {
            onError?.(`Failed to search files: ${error instanceof Error ? error.message : String(error)}`);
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
  }, [enabled, isFileSearchVisible, fileSearchQuery, onError]);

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
