import type { KeyboardEvent, MouseEvent } from "react";

/** Marks the primary select control of a file row; row actions never carry it. */
const FILE_NAV_ROW_ATTRIBUTE = "data-file-nav-row";
export const fileNavRowProps = {
  [FILE_NAV_ROW_ATTRIBUTE]: "",
  // macOS WebKit can activate a button without focusing it. Establish the key
  // origin on the primary control, including clicks on its nested filename text.
  onClickCapture(event: MouseEvent<HTMLButtonElement>) {
    if (event.button === 0) event.currentTarget.focus({ preventScroll: true });
  },
} as const;

/**
 * Focus-scoped ArrowUp/ArrowDown navigation between the currently rendered
 * primary file rows of one list container. Moving to a row activates it exactly
 * like a click, so the owning selection callback stays the single selection
 * owner. Boundaries stop (no wraparound); other keys, modified or composing
 * events and non-row targets are left untouched.
 */
export function navigateFileRowsByArrow(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (step === 0) return;
  const origin = (event.target as HTMLElement).closest<HTMLElement>(`[${FILE_NAV_ROW_ATTRIBUTE}]`);
  if (!origin || !event.currentTarget.contains(origin)) return;
  event.preventDefault();
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(`[${FILE_NAV_ROW_ATTRIBUTE}]`),
  );
  const destination = rows[rows.indexOf(origin) + step];
  if (!destination) return;
  destination.focus({ preventScroll: true });
  destination.scrollIntoView?.({ block: "nearest" });
  destination.click();
}
