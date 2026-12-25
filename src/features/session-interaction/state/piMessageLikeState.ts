import type { PayloadAction } from "@reduxjs/toolkit";
import { messageLikeExcerpt } from "../domain/messageLikes";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";

export function toggleMessageLike(
  state: PiRpcState,
  action: PayloadAction<{ sessionId: string; entryId: string; text: string }>,
) {
  const { sessionId, entryId, text } = action.payload;
  const session = state.sessions[sessionId];
  if (!session) return;
  const likes = (session.messageLikes ??= {});
  const like = likes[entryId];
  if (like?.status === "pending") delete likes[entryId];
  if (!like) {
    const excerpt = messageLikeExcerpt(text);
    if (excerpt) likes[entryId] = { excerpt, status: "pending" };
  }
}

export function claimMessageLikes(session: PiRpcSessionState, requestId: string) {
  const likes = session.messageLikes;
  if (!likes) return;
  for (const [id, like] of Object.entries(likes)) {
    if (like.status === "pending")
      likes[id] = { excerpt: like.excerpt, status: "queued", requestId };
  }
}

export function messageLikeExcerpts(session: PiRpcSessionState | undefined, requestId: string) {
  return Object.values(session?.messageLikes ?? {}).flatMap((like) =>
    like.status === "queued" && like.requestId === requestId ? [like.excerpt] : [],
  );
}

export function settleMessageLikes(
  session: PiRpcSessionState,
  status: "pending" | "sent" | "discarded",
  matches: (requestId: string) => boolean,
) {
  const likes = session.messageLikes;
  if (!likes) return;
  for (const [id, like] of Object.entries(likes)) {
    if (like.status !== "queued" || !matches(like.requestId)) continue;
    if (status === "discarded") delete likes[id];
    else likes[id] = { excerpt: like.excerpt, status };
  }
}
