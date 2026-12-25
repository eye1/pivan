export type MessageLike = { excerpt: string } & (
  { status: "pending" | "sent" } | { status: "queued"; requestId: string }
);

export type MessageLikes = Readonly<Record<string, MessageLike>>;

export function messageLikeExcerpt(text: string): string {
  const normalized = text.replace(/[\p{White_Space}\uFEFF]+/gu, " ").trim();
  if (normalized.length <= 160) return normalized;
  const characters = Array.from(normalized);
  return characters.length > 160 ? `${characters.slice(0, 159).join("")}…` : normalized;
}
