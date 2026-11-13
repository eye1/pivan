import type { KanbanTask as TaskSummary } from "../domain/runContract";
import {
  PromptTemplateRenderError,
  renderWorkspacePromptTemplate,
} from "../../../lib/workspacePromptRenderer";
import {
  readWorkspacePromptTemplate,
  type WorkspacePromptTemplate,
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
  'pivan-harness pr-smoke-assets --source-worktree "$PIVAN_SOURCE_WORKTREE" --task <TNNNN> --task-path "$PIVAN_TASK_PATH" --label "<scenario>" --screenshot <absolute-path> --analysis "<actual visual inspection result>"';

type DispatcherPromptInput = {
  task: TaskSummary;
  metadata: KanbanMetadata | null | undefined;
  runId: string;
  hitlGates?: Partial<KanbanStartHitlGates> | null;
};

function buildPivanTaskBacklinkBlock(task: TaskSummary) {
  return `## Pivan task\n\n- Task: ${task.id} — ${task.slug}\n- Checklist: ${task.path}/checklist.md\n- Task folder: ${task.path}`;
}

function buildDispatcherPromptContext({
  task,
  metadata,
  runId,
  hitlGates = DEFAULT_HITL_GATES,
}: DispatcherPromptInput) {
  return {
    taskId: task.id,
    taskSlug: task.slug,
    taskPath: task.path,
    taskStatePath: task.path,
    runId,
    lane: formatKanbanLane(metadata?.currentLane),
    policySummary: formatPolicyExceptions(metadata),
    hitlGateSummary: formatHitlGateSummary(normalizeKanbanStartHitlGates(hitlGates)),
    transitionCommand,
    smokeAssetCommand: smokeAssetHelperCommand,
    pivanTaskBacklinkBlock: buildPivanTaskBacklinkBlock(task),
    terminalVerifierCommand:
      "pivan-harness kanban-terminal-state --soft-exit <task-path> [--pr-json <file>]",
  };
}

function renderDispatcherPrompt(template: WorkspacePromptTemplate, input: DispatcherPromptInput) {
  // Fail closed on obsolete constraints in either compiled copy; never repair workspace files.
  const content = template.content.replace(/^Deadline: {{\s*deadline\s*}}\r?\n/gm, "");
  if (/\bdeadline\b/i.test(content)) {
    throw new PromptTemplateRenderError(
      "obsolete deadline instructions in the bundled asset require a Pivan source correction and rebuild",
      template.id,
      template.relativePath,
    );
  }
  const values = buildDispatcherPromptContext(input);
  const keys = Object.keys(values);
  return renderWorkspacePromptTemplate({ ...template, content }, keys, keys, values);
}

export async function renderWorkspaceSingleCardDispatcherPrompt(input: DispatcherPromptInput) {
  return renderSingleCardDispatcherPrompt(
    await readWorkspacePromptTemplate("kanban-dispatcher"),
    input,
  );
}

/** @public Synchronous renderer of a supplied template; production uses the async builder. */
export function renderSingleCardDispatcherPrompt(
  template: WorkspacePromptTemplate,
  input: DispatcherPromptInput,
) {
  return renderDispatcherPrompt(template, input);
}
