import type { KanbanRemoteCiRequest, KanbanRepository } from "../../../shared/kanban";

/** Only metadata consumed by monitoring; no dependency on the shell's root DTO. */
export type MonitorTask = {
  path: string;
  statusText: string | null;
  kanban?: {
    repositories: KanbanRepository[];
    remoteCi?: { activeRequests: KanbanRemoteCiRequest[] } | null;
  } | null;
};

export type MonitorWorkspace = {
  root: string;
  epics: Array<{ tasks: MonitorTask[] }>;
  repos: Array<{ name: string; path: string; isGitRepo: boolean }>;
};
