import type {
  CiMonitorRecord,
  EpicSummary,
  KanbanMetadata,
  TaskSummary,
  WorkspaceSummary,
} from "../../types";
import { makeCiMonitorRecord } from "./ci";
import { makeEpicSummary } from "./epic";
import { makeKanbanMetadata } from "./kanban";
import { makeTaskSummary } from "./task";
import { makeWorkspaceSummary } from "./workspace";

const DEFAULT_WORKSPACE_ROOT = "/ws";
const DEFAULT_REPOHUB_EPIC_ID = "E0007";
const DEFAULT_REPOHUB_EPIC_SLUG = "repohub-gui";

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
  const epicId = options.epicId ?? DEFAULT_REPOHUB_EPIC_ID;
  const epicSlug = options.epicSlug ?? DEFAULT_REPOHUB_EPIC_SLUG;
  return options.epicPath ?? `${DEFAULT_WORKSPACE_ROOT}/epics/${epicId}-${epicSlug}`;
}

function pathForTask(id: string, slug: string, options: TaskInEpicOptions = {}): string {
  return `${epicPathFromOptions(options)}/${id}-${slug}`;
}

export function makeTaskInEpic(
  overrides: Partial<TaskSummary> = {},
  options: TaskInEpicOptions = {},
): TaskSummary {
  const id = overrides.id ?? "T001";
  const slug = overrides.slug ?? "test-task";
  return makeTaskSummary({
    id,
    slug,
    path: overrides.path ?? pathForTask(id, slug, options),
    ...overrides,
  });
}

export function makeRepohubTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeTaskInEpic(overrides, {
    epicId: DEFAULT_REPOHUB_EPIC_ID,
    epicSlug: DEFAULT_REPOHUB_EPIC_SLUG,
  });
}

export function makeNotStartedTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeRepohubTask({
    statusText: "🟡 Not started",
    progressPercent: 0,
    progressText: "0%",
    ...overrides,
  });
}

export function makeActiveTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeRepohubTask({
    statusText: "🟡 In progress",
    progressPercent: 50,
    progressText: "50%",
    ...overrides,
  });
}

export function makeDoneTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeRepohubTask({
    statusText: "✅ Done",
    progressPercent: 100,
    progressText: "100%",
    ...overrides,
  });
}

export function makeBlockedTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeRepohubTask({
    statusText: "🟡 In progress — blocked by test",
    progressPercent: 70,
    progressText: "70%",
    ...overrides,
  });
}

export function makeRepohubEpicWithTasks(
  tasks: TaskSummary[],
  overrides: Partial<EpicSummary> = {},
): EpicSummary {
  return makeEpicSummary({
    id: DEFAULT_REPOHUB_EPIC_ID,
    slug: DEFAULT_REPOHUB_EPIC_SLUG,
    path: `${DEFAULT_WORKSPACE_ROOT}/epics/${DEFAULT_REPOHUB_EPIC_ID}-${DEFAULT_REPOHUB_EPIC_SLUG}`,
    statusText: "🟡 In progress",
    tasks,
    ...overrides,
  });
}

export function makeRepohubWorkspaceWithTasks(
  tasks: TaskSummary[],
  options: WorkspaceWithTasksOptions = {},
): WorkspaceSummary {
  const root = options.root ?? DEFAULT_WORKSPACE_ROOT;
  const epicPath =
    options.epicOverrides?.path ??
    options.epicPath ??
    `${root}/epics/${options.epicId ?? DEFAULT_REPOHUB_EPIC_ID}-${
      options.epicSlug ?? DEFAULT_REPOHUB_EPIC_SLUG
    }`;
  const epic = makeRepohubEpicWithTasks(tasks, {
    id: options.epicId ?? DEFAULT_REPOHUB_EPIC_ID,
    slug: options.epicSlug ?? DEFAULT_REPOHUB_EPIC_SLUG,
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
  return makeRepohubTask({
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
      pr: "#10",
      prNumber: "10",
      prUrl: "https://github.com/acme/repohub-gui/pull/10",
      prState: "open",
      prCi: "pending",
      ...kanban,
    },
  });
  return {
    task,
    ciMonitorRecord: makeCiMonitorRecord({
      taskPath: task.path,
      prRef: task.kanban?.pr ?? "#10",
      prUrl: task.kanban?.prUrl ?? "https://github.com/acme/repohub-gui/pull/10",
      prNumber: Number(task.kanban?.prNumber ?? 10),
      headRefName: task.kanban?.featureBranch ?? "e0007-test",
      ...ci,
    }),
  };
}

export function makeTaskCockpitWorkspaceScenario(
  tasks: TaskSummary[],
  options: WorkspaceWithTasksOptions = {},
): { summary: WorkspaceSummary } {
  return { summary: makeRepohubWorkspaceWithTasks(tasks, options) };
}
