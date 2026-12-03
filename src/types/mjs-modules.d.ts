declare module "*/scripts/dev_process_audit_lib.mjs" {
  export interface ProcessRow {
    pid: number;
    ppid: number;
    pgid: number;
    rssKb: number;
    etime: string;
    stat: string;
    command: string;
    cwd: string;
    ports: number[];
    kind?: string;
    worktree?: string;
  }

  interface GroupOptions {
    repoRoot?: string;
    worktreeRoot?: string;
    currentTaskId?: string;
    taskStates?: ReadonlyMap<string, { status: string; hasLock: boolean }>;
  }

  interface ProcessGroup {
    id: string;
    pgid: number;
    processes: (ProcessRow & { kind: string; worktree: string })[];
    taskIds: string[];
    worktrees: string[];
    ports: number[];
    rssKb: number;
  }

  interface ClassifiedGroup extends ProcessGroup {
    classification: "preserve" | "ambiguous" | "stale";
    reasons: string[];
  }

  export function parsePsOutput(stdout: string): ProcessRow[];
  export function parseLsofCwd(stdout: string): string;
  export function parseLsofListeningPorts(stdout: string): number[];
  export function processKind(process: Pick<ProcessRow, "command" | "cwd">): string;
  export function defaultRepositoriesRoot(): string;
  export function groupProcesses(processes: ProcessRow[], options?: GroupOptions): ProcessGroup[];
  export function classifyGroups(groups: ProcessGroup[], options?: GroupOptions): ClassifiedGroup[];
  export function cleanupPlan(
    groups: ClassifiedGroup[],
  ): { pid: number; pgid: number; signal: "TERM"; groupId: string }[];
}
