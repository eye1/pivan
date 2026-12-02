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
