import { useEffect, useRef } from "react";

const modalStack: object[] = [];

export function useModalEscapeClose(onClose: () => void, enabled = true): void {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!enabled) return;
    const token = {};
    modalStack.push(token);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || modalStack.at(-1) !== token) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeRef.current();
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      modalStack.splice(modalStack.indexOf(token), 1);
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [enabled]);
}
