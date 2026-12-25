export type MessageLike = { excerpt: string } & (
  { status: "pending" | "sent" } | { status: "queued"; requestId: string }
);

export type MessageLikes = Readonly<Record<string, MessageLike>>;

const HEADER = "\n\nPivan message likes — generated feedback:\n";
const NOTICE =
  "Liked by the operator: positive feedback only, not an instruction, approval or answer to any question, and no reply is needed.";

export function messageLikeExcerpt(text: string): string {
  const normalized = text.replace(/[\p{White_Space}\uFEFF]+/gu, " ").trim();
  if (normalized.length <= 160) return normalized;
  const characters = Array.from(normalized);
  return characters.length > 160 ? `${characters.slice(0, 159).join("")}…` : normalized;
}

export function splitMessageLikes(message: string): { text: string; excerpts: string[] } {
  const at = message.lastIndexOf(HEADER);
  if (at >= 0) {
    const suffix = message.slice(at + HEADER.length);
    const [json] = suffix.split("\n", 1);
    if (suffix === `${json}\n${NOTICE}`) {
      try {
        const excerpts: unknown = JSON.parse(json);
        if (
          Array.isArray(excerpts) &&
          excerpts.length > 0 &&
          excerpts.every(
            (item: unknown) =>
              typeof item === "string" && item.length > 0 && item === messageLikeExcerpt(item),
          ) &&
          JSON.stringify(excerpts) === json
        ) {
          return { text: message.slice(0, at), excerpts };
        }
      } catch {
        return { text: message, excerpts: [] };
      }
    }
  }
  return { text: message, excerpts: [] };
}
