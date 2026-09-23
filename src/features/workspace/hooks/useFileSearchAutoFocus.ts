// Auto-focus search input when file search panel becomes visible.
// Extracted from useAppLifecycle (effect #6).
import { useEffect } from "react";

export function useFileSearchAutoFocus(
  isFileSearchVisible: boolean,
  fileSearchInputRef: React.RefObject<HTMLInputElement | null>,
) {
  useEffect(() => {
    if (!isFileSearchVisible) return;
    fileSearchInputRef.current?.focus();
  }, [isFileSearchVisible, fileSearchInputRef]);
}
