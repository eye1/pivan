import type { KanbanRemoteCiRequest, KanbanRepository } from "../../../shared/kanban";

/** Only metadata consumed by monitoring; no dependency on the shell's root DTO. */
export type MonitorTask = {
  path: string;
  statusText: string | null;
  kanban?: {
    repositories: KanbanRepository[];
    substate?: string | null;
    scheduler?: { runId: string | null; runState: string | null } | null;
    remoteCi?: {
      activeRequests: KanbanRemoteCiRequest[];
      // Presence keeps observation alive; this projection never interprets proof.
      runHistory?: readonly unknown[];
    } | null;
  } | null;
};

export type MonitorWorkspace = {
  root: string;
  epics: Array<{ tasks: MonitorTask[] }>;
  repos: Array<{ name: string; path: string; isGitRepo: boolean }>;
};
