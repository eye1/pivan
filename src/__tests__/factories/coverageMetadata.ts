import wire from "../../../tools/pivan-harness/tests/fixtures/remote-ci-coverage-v1.json";
import { parseKanbanJsonContent } from "../../features/kanban/model/kanbanJson";
import { makeKanbanMetadata } from "./index";

export const coverageVariants = ["omitted", "plain", "merge"] as const;
export type CoverageVariant = (typeof coverageVariants)[number];

/** Decode actual wire JSON instead of bypassing the repaired codec with a DTO. */
export function decodedCoverageMetadata(
  overrides: Parameters<typeof makeKanbanMetadata>[0],
  variant: CoverageVariant,
) {
  const history: Record<string, unknown> = structuredClone(wire.metadata.remoteCi.runHistory[0]);
  if (variant === "omitted") delete history.coverage;
  else history.coverage = structuredClone(wire.valid[variant === "merge" ? 1 : 0]);
  const raw = {
    ...makeKanbanMetadata(overrides),
    remoteCi: { activeRequests: [], runHistory: [history] },
  };
  const parsed = parseKanbanJsonContent(JSON.stringify(raw));
  if (!parsed) throw new Error("Coverage timing fixture failed schema decoding");
  return parsed;
}
