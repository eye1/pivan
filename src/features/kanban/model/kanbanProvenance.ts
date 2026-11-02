import type { KanbanMetadata } from "../../../shared/kanban";
import { parseImplementationTimestamp } from "./kanbanImplementationTimestamp";
import { isModelIdentity } from "./modelIdentity";

type Provenance = Pick<
  KanbanMetadata,
  | "implementationStartedAt"
  | "createdWithPivanVersion"
  | "firstImplementationPivanVersion"
  | "plannerModel"
>;

/** Optional descriptive fields: no backfill, inference or execution authority. */
export function parseKanbanProvenance(item: Record<string, unknown>): Provenance {
  const result: Provenance = {};
  for (const key of [
    "plannerModel",
    "createdWithPivanVersion",
    "firstImplementationPivanVersion",
    "implementationStartedAt",
  ] as const) {
    const value = item[key];
    if (value === undefined) continue;
    if (value !== null && typeof value !== "string")
      throw new Error(`kanban.json.${key} must be a string or null.`);
    if (
      key === "implementationStartedAt" &&
      value !== null &&
      (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
        parseImplementationTimestamp(value) === null)
    ) {
      throw new Error(
        "kanban.json.implementationStartedAt must be a valid calendar instant with timezone.",
      );
    }
    if (key === "plannerModel" && value !== null && !isModelIdentity(value))
      throw new Error("kanban.json.plannerModel must be a provider/model identity or null.");
    result[key] = value;
  }
  return result;
}
