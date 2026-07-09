import type { EpicSummary } from "../types";

export type NewPiSessionMode = "plain" | "resume" | "epic-assistant" | "create-task";

export function buildEpicAssistantPiSessionLabel(epic: Pick<EpicSummary, "id" | "slug">): string {
  return `Epic assistant · ${epic.id} · ${epic.slug}`;
}

export function buildEpicAssistantPiSessionName(epic: Pick<EpicSummary, "id" | "slug">): string {
  return `Epic assistant ${epic.id} ${epic.slug}`.slice(0, 120);
}
