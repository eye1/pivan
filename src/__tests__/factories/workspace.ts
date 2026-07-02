import type { WorkspaceSummary } from "../../types";

export function makeWorkspaceSummary(overrides: Partial<WorkspaceSummary> = {}): WorkspaceSummary {
  return {
    root: "/ws",
    epics: [],
    repos: [],
    currentUser: { name: "Test User", error: null },
    ...overrides,
  };
}
