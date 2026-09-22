import { assertKanbanImplementationStartPersisted } from "../model/kanbanMetadataWriter";
import { parseKanbanJsonContent } from "../model/kanbanJson";
import {
  buildWorkspaceKanbanCleanSessionResumePrompt,
  buildWorkspaceKanbanInterruptedResumePrompt,
  buildWorkspaceKanbanPreflightResumePrompt,
  buildWorkspaceKanbanRunningResumePrompt,
} from "../prompts/kanbanHandoffPrompts";
import {
  assertKanbanFinalizationState,
  buildKanbanSchedulerFiles,
  buildMissingSessionReconciliationRequest,
  normalizeKanbanStartHitlGates,
} from "../model/kanbanScheduler";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../prompts/kanbanDispatcherPrompt";
import { buildTaskPiRpcShellContext } from "../../../lib/piRpcShellContext";

import type { KanbanRunCapabilities } from "../application/runCapabilities";
export const kanbanRunCodecs: KanbanRunCapabilities["codecs"] = {
  assertStarted: assertKanbanImplementationStartPersisted,
  assertFinalized: assertKanbanFinalizationState,
  buildFiles: buildKanbanSchedulerFiles,
  reconciliation: buildMissingSessionReconciliationRequest,
  normalizeGates: normalizeKanbanStartHitlGates,
  dispatcherPrompt: renderWorkspaceSingleCardDispatcherPrompt,
  shellContext: buildTaskPiRpcShellContext,
  parseMetadata: parseKanbanJsonContent,
  prompts: {
    cleanResume: buildWorkspaceKanbanCleanSessionResumePrompt,
    interruptedResume: buildWorkspaceKanbanInterruptedResumePrompt,
    preflightResume: buildWorkspaceKanbanPreflightResumePrompt,
    runningResume: buildWorkspaceKanbanRunningResumePrompt,
  },
};
