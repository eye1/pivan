import { buildSingleCardDispatcherPrompt as buildSingleCardDispatcherPromptFromScheduler } from "../features/kanban/model/kanbanScheduler";
import { buildSingleCardDispatcherPrompt as buildSingleCardDispatcherPromptFromTemplate } from "../features/kanban/model/kanbanPromptTemplate";
import { PromptTemplateRenderError } from "./workspacePromptRenderer";
import { buildEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { guidedCreateTaskCategoryGuidance } from "../features/session-launch/prompts/guidedCreateTaskPrompt";
import { buildGuidedCreateTaskPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { buildHarnessSyncRepairPrompt } from "../features/session-launch/prompts/harnessSyncRepairPrompt";
import { renderSingleCardDispatcherPrompt } from "../features/kanban/prompts/kanbanDispatcherPrompt";
import {
  buildKanbanCleanSessionResumePrompt,
  buildKanbanPreflightResumePrompt,
  buildKanbanRunningResumePrompt,
} from "../features/kanban/prompts/kanbanHandoffPrompts";
import { buildLocalHarnessCheckRepairPrompt } from "../features/monitoring/prompts/localHarnessCheckRepairPrompt";
import { buildRemoteCiRepairPrompt } from "../features/monitoring/prompts/remoteCiRepairPrompt";

// Legacy synchronous prompt builders remain exported for focused unit tests and
// diff-stability while runtime call sites use selected-workspace templates.
// Reference them from production entry analysis so dead-code checks do not
// mistake that compatibility surface for accidental exports.
void [
  buildSingleCardDispatcherPromptFromScheduler,
  buildSingleCardDispatcherPromptFromTemplate,
  PromptTemplateRenderError,
  buildEpicAssistantPrompt,
  guidedCreateTaskCategoryGuidance,
  buildGuidedCreateTaskPrompt,
  buildHarnessSyncRepairPrompt,
  renderSingleCardDispatcherPrompt,
  buildKanbanCleanSessionResumePrompt,
  buildKanbanPreflightResumePrompt,
  buildKanbanRunningResumePrompt,
  buildLocalHarnessCheckRepairPrompt,
  buildRemoteCiRepairPrompt,
];
