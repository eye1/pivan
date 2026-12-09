import type { PiRpcResponsePayload } from "../types/piRpc";

export function validCreatorSlug(slug: unknown): slug is string {
  return (
    typeof slug === "string" &&
    slug.length <= 64 &&
    slug.split("-").every((segment) => segment.length > 0 && !/[^a-z0-9]/.test(segment))
  );
}

export function creatorSlugSessionName(slug: string): string {
  return `Create · ${slug}`;
}

export function createdTaskSessionName(taskId: string, slug: string): string {
  return `Create task · ${taskId} · ${slug}`;
}

export function confirmedPiSessionName(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const value = (data as { sessionName?: unknown }).sessionName;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function assertSuccessfulPiNameResponse(
  response: PiRpcResponsePayload,
  operation: "get_state" | "set_session_name",
): void {
  if (response.success !== false) return;
  const data = response.data;
  const record = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const candidate = record?.error ?? record?.errorMessage ?? record?.message;
  const detail = typeof candidate === "string" && candidate.trim() ? `: ${candidate.trim()}` : "";
  throw new Error(`Pi RPC rejected ${operation}${detail}`);
}
