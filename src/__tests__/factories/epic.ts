import type { EpicSummary } from "../../types";

/**
 * Canonical epic summary factory. Defaults include no tasks so tests can make
 * the epic/task relationship explicit at the call site.
 */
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
