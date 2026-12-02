import type { KeyboardEvent, MouseEvent } from "react";

const FILE_NAV_ROW_ATTRIBUTE = "data-file-nav-row";
export const fileNavRowProps = {
  [FILE_NAV_ROW_ATTRIBUTE]: "",
  onClickCapture(event: MouseEvent<HTMLButtonElement>) {
    if (event.button === 0) event.currentTarget.focus({ preventScroll: true });
  },
} as const;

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
