import type { EpicSummary } from "../../types";

export function makeEpicSummary(overrides: Partial<EpicSummary> = {}): EpicSummary {
  return {
    id: "E0007",
    slug: "repohub-gui",
    path: "/ws/epics/E0007-repohub-gui",
    statusText: "🟡 In progress",
    tasks: [],
    ...overrides,
  };
}
