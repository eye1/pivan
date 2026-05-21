// Lifecycle effects for App.tsx — keyboard shortcuts, global event listeners.
// Extracted to satisfy the no-app-tsx-prop-relay rule: App.tsx must not call useEffect.
import { useEffect } from "react";
import { useAppDispatch } from "../store/hooks";
import { userRecentsPickerShown } from "../store/slices/uiPrefsSlice";

export function useAppLifecycle() {
  const dispatch = useAppDispatch();

  // T083 — Cmd+E shortcut for recents picker (capture phase so it works with terminal focused)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "e") {
        e.preventDefault();
        e.stopPropagation();
        dispatch(userRecentsPickerShown());
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [dispatch]);
}
