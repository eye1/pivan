import type { KeyboardEventHandler, MouseEventHandler, PointerEventHandler } from "react";

export function SessionPinButton({
  label,
  pinned,
  onPointerDown,
  onKeyDown,
  onClick,
}: {
  label: string;
  pinned: boolean;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  const action = `${pinned ? "Unpin" : "Pin"} ${label}`;
  return (
    <button
      type="button"
      className="pi-session-pin-button"
      aria-label={action}
      aria-pressed={pinned}
      title={action}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
    >
      <svg
        viewBox="0 0 16 16"
        width="13"
        height="13"
        aria-hidden="true"
        fill={pinned ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m9 2 5 5-2 .6-2 2 .3 2.4L4 5.7l2.4.3 2-2L9 2ZM7 9l-4 4" />
      </svg>
    </button>
  );
}
