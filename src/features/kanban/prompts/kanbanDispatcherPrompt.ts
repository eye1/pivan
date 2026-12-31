import {
  taskStarterLabel,
  type KanbanTask as TaskSummary,
  type TaskStarter,
} from "../domain/runContract";
import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import { taskEpicPath } from "../../../lib/piRpcShellContext";
import {
  readBundledPromptTemplate,
  type BundledPromptTemplate,
} from "../../../services/promptTemplates";
import type { KanbanMetadata } from "../../../shared/kanban";
import { formatKanbanLane } from "../model/kanbanBoard";
import { DEFAULT_HITL_GATES } from "../domain/schedulerTypes";
import type { KanbanStartHitlGates } from "../domain/startIntent";
import {
  formatHitlGateSummary,
  formatPolicyExceptions,
  normalizeKanbanStartHitlGates,
} from "../model/kanbanSchedulerPolicy";

const transitionCommand =
  'pivan-harness kanban-transition <task-path> --phase implementation|validation|delivery|qa|review-pr|runner-merge-pending|needs-operator|ci-failed|validation-failed|blocked|done --next-action "..." --evidence "..."';
const smokeAssetHelperCommand =
  'pivan-harness smoke-evidence --source-worktree "$PIVAN_SOURCE_WORKTREE" --task <TNNNN> --task-path "$PIVAN_TASK_PATH" --label "<scenario>" --screenshot <absolute-path> --analysis "<actual visual inspection result>"';

type DispatcherPromptInput = {
  task: TaskSummary;
  metadata: KanbanMetadata | null | undefined;
  runId: string;
  hitlGates?: Partial<KanbanStartHitlGates> | null;
  startedBy?: TaskStarter;
};

function buildDispatcherPromptContext({
  task,
  metadata,
  runId,
  hitlGates = DEFAULT_HITL_GATES,
  startedBy,
}: DispatcherPromptInput) {
  return {
    taskId: task.id,
    taskSlug: task.slug,
    taskPath: task.path,
    taskStatePath: task.path,
    epicPath: taskEpicPath(task.path) ?? "${PIVAN_EPIC_PATH}",
    runId,
    lane: formatKanbanLane(metadata?.currentLane),
    startedBy: startedBy
      ? `\nStarted by: ${taskStarterLabel(startedBy)}, as recorded by the Pivan app. The "one-click" controller name is the launch path, not who started you.`
      : "",
    policySummary: formatPolicyExceptions(metadata),
    hitlGateSummary: formatHitlGateSummary(normalizeKanbanStartHitlGates(hitlGates)),
    transitionCommand,
    smokeAssetCommand: smokeAssetHelperCommand,
  };
}

function renderDispatcherPrompt(template: BundledPromptTemplate, input: DispatcherPromptInput) {
  const values = buildDispatcherPromptContext(input);
  const keys = Object.keys(values);
  return renderBundledPromptTemplate(template, keys, keys, values);
}

export async function renderWorkspaceSingleCardDispatcherPrompt(input: DispatcherPromptInput) {
  return renderDispatcherPrompt(await readBundledPromptTemplate("kanban-dispatcher"), input);
}
