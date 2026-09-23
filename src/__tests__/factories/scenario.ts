import type { CiMonitorRecord } from "../../shared/monitoring";
import type { EpicSummary, TaskSummary, WorkspaceSummary } from "../../types";
import type { KanbanMetadata } from "../../shared/kanban";
import { makeCiMonitorRecord } from "./ci";
import { makeEpicSummary } from "./epic";
import { makeKanbanMetadata } from "./kanban";
import { makeTaskSummary } from "./task";
import { makeWorkspaceSummary } from "./workspace";

const DEFAULT_WORKSPACE_ROOT = "/ws";
const DEFAULT_PIVAN_EPIC_ID = "E0007";
const DEFAULT_PIVAN_EPIC_SLUG = "repohub-gui";

export type TaskInEpicOptions = {
  epicId?: string;
  epicSlug?: string;
  epicPath?: string;
};

export type WorkspaceWithTasksOptions = TaskInEpicOptions & {
  root?: string;
  epicOverrides?: Partial<EpicSummary>;
  workspaceOverrides?: Partial<WorkspaceSummary>;
  extraEpics?: EpicSummary[];
};

export type KanbanTaskScenarioInput = Omit<Partial<TaskSummary>, "kanban"> & {
  kanban?: Partial<KanbanMetadata>;
};

export type PrTrackedKanbanTaskScenarioInput = KanbanTaskScenarioInput & {
  ci?: Partial<CiMonitorRecord>;
};

function epicPathFromOptions(options: TaskInEpicOptions = {}): string {
  const epicId = options.epicId ?? DEFAULT_PIVAN_EPIC_ID;
  const epicSlug = options.epicSlug ?? DEFAULT_PIVAN_EPIC_SLUG;
  return options.epicPath ?? `${DEFAULT_WORKSPACE_ROOT}/epics/${epicId}-${epicSlug}`;
}

function pathForTask(id: string, slug: string, options: TaskInEpicOptions = {}): string {
  return `${epicPathFromOptions(options)}/${id}-${slug}`;
}

export function makeTaskInEpic(
  overrides: Partial<TaskSummary> = {},
  options: TaskInEpicOptions = {},
): TaskSummary {
  const id = overrides.id ?? "T0001";
  const slug = overrides.slug ?? "test-task";
  return makeTaskSummary({
    id,
    slug,
    path: overrides.path ?? pathForTask(id, slug, options),
    ...overrides,
  });
}

export function makePivanTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeTaskInEpic(overrides, {
    epicId: DEFAULT_PIVAN_EPIC_ID,
    epicSlug: DEFAULT_PIVAN_EPIC_SLUG,
  });
}

export function makeNotStartedTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makePivanTask({
    statusText: "🟡 Not started",
    progressPercent: 0,
    progressText: "0%",
    ...overrides,
  });
}

export function makeActiveTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makePivanTask({
    statusText: "🟡 In progress",
    progressPercent: 50,
    progressText: "50%",
    ...overrides,
  });
}

export function makeDoneTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makePivanTask({
    statusText: "✅ Done",
    progressPercent: 100,
    progressText: "100%",
    ...overrides,
  });
}

export function makeBlockedTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makePivanTask({
    statusText: "🟡 In progress — blocked by test",
    progressPercent: 70,
    progressText: "70%",
    ...overrides,
  });
}

export function makePivanEpicWithTasks(
  tasks: TaskSummary[],
  overrides: Partial<EpicSummary> = {},
): EpicSummary {
  return makeEpicSummary({
    id: DEFAULT_PIVAN_EPIC_ID,
    slug: DEFAULT_PIVAN_EPIC_SLUG,
    path: `${DEFAULT_WORKSPACE_ROOT}/epics/${DEFAULT_PIVAN_EPIC_ID}-${DEFAULT_PIVAN_EPIC_SLUG}`,
    statusText: "🟡 In progress",
    tasks,
    ...overrides,
  });
}

export function makePivanWorkspaceWithTasks(
  tasks: TaskSummary[],
  options: WorkspaceWithTasksOptions = {},
): WorkspaceSummary {
  const root = options.root ?? DEFAULT_WORKSPACE_ROOT;
  const epicPath =
    options.epicOverrides?.path ??
    options.epicPath ??
    `${root}/epics/${options.epicId ?? DEFAULT_PIVAN_EPIC_ID}-${
      options.epicSlug ?? DEFAULT_PIVAN_EPIC_SLUG
    }`;
  const epic = makePivanEpicWithTasks(tasks, {
    id: options.epicId ?? DEFAULT_PIVAN_EPIC_ID,
    slug: options.epicSlug ?? DEFAULT_PIVAN_EPIC_SLUG,
    path: epicPath,
    ...options.epicOverrides,
  });
  return makeWorkspaceSummary({
    root,
    epics: [epic, ...(options.extraEpics ?? [])],
    ...options.workspaceOverrides,
  });
}

export function makeKanbanTaskScenario(input: KanbanTaskScenarioInput = {}): TaskSummary {
  const { kanban, ...taskOverrides } = input;
  return makePivanTask({
    statusText: "🟡 In progress",
    progressPercent: 70,
    progressText: "70%",
    kanban: makeKanbanMetadata(kanban),
    ...taskOverrides,
  });
}

export function makeDispatcherKanbanTask(input: KanbanTaskScenarioInput = {}): TaskSummary {
  const { kanban, ...taskOverrides } = input;
  return makeKanbanTaskScenario({
    statusText: "🟡 Not started",
    progressPercent: 0,
    progressText: "0%",
    ...taskOverrides,
    kanban: {
      modeType: "Dispatcher-managed",
      autonomyLevel: "A3",
      currentLane: "Intake",
      substate: "Ready to start",
      handoffNextAction: "Start the dispatcher-managed Kanban run.",
      ...kanban,
    },
  });
}

export function makePrTrackedKanbanTaskScenario(input: PrTrackedKanbanTaskScenarioInput = {}): {
  task: TaskSummary;
  ciMonitorRecord: CiMonitorRecord;
} {
  const { ci, kanban, ...taskOverrides } = input;
  const task = makeKanbanTaskScenario({
    ...taskOverrides,
    kanban: {
      currentLane: "Review/PR",
      substate: "PR open",
      repositories: [
        {
          name: "repohub-gui",
          baseBranch: "main",
          featureBranch: "e0007-test",
          deployTarget: null,
          pullRequests: [
            {
              number: 10,
              url: "https://github.com/acme/repohub-gui/pull/10",
              state: "open",
              ci: "pending",
              taskLink: null,
            },
          ],
        },
      ],
      ...kanban,
    },
  });
  const repository = task.kanban?.repositories[0];
  const pullRequest = repository?.pullRequests[0];
  return {
    task,
    ciMonitorRecord: makeCiMonitorRecord({
      taskPath: task.path,
      prRef: pullRequest?.url ?? (pullRequest?.number ? `#${pullRequest.number}` : "#10"),
      prUrl: pullRequest?.url ?? "https://github.com/acme/repohub-gui/pull/10",
      prNumber: pullRequest?.number ?? 10,
      headRefName: repository?.featureBranch ?? "e0007-test",
      ...ci,
    }),
  };
}

export function makeTaskCockpitWorkspaceScenario(
  tasks: TaskSummary[],
  options: WorkspaceWithTasksOptions = {},
): { summary: WorkspaceSummary } {
  return { summary: makePivanWorkspaceWithTasks(tasks, options) };
}
