import { createContext, useContext } from "react";
import type { MessageLikes } from "../domain/messageLikes";

export const MessageLikesContext = createContext<{
  likes?: MessageLikes;
  toggle: (entryId: string, text: string) => void;
} | null>(null);

const titles = {
  pending: "Remove like (goes with your next message)",
  queued: "Liked: queued with your message",
  sent: "Liked: sent",
};

export function MessageLikeButton({ entryId, text }: { entryId?: string; text: string }) {
  const feedback = useContext(MessageLikesContext);
  if (!feedback || !entryId) return null;
  const like = feedback.likes?.[entryId];
  const locked = like?.status === "queued" || like?.status === "sent";
  return (
    <button
      type="button"
      className="icon-button pi-reply-copy-button pi-message-like-button"
      aria-label="Like message"
      aria-pressed={Boolean(like)}
      aria-disabled={locked || undefined}
      title={like ? titles[like.status] : "Like: goes with your next message"}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!locked) feedback.toggle(entryId, text);
      }}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill={like ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="1.5" y="7" width="3" height="7" rx="0.7" />
        <path d="M4.5 7.5 7.4 2h.8c1 0 1.5.8 1.3 1.7L9 6.5h4.2a1.2 1.2 0 0 1 1.2 1.5l-1.1 4.7a1.7 1.7 0 0 1-1.7 1.3H7l-2.5-1" />
      </svg>
    </button>
  );
}
