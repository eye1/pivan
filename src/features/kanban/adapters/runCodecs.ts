import {
  appendTraceCheckpoint,
  assertKanbanImplementationStartPersisted,
} from "../model/kanbanMetadataWriter";
import { parseKanbanJsonContent } from "../model/kanbanJson";
import {
  buildWorkspaceKanbanCleanSessionResumePrompt,
  buildWorkspaceKanbanInterruptedResumePrompt,
  buildWorkspaceKanbanPreflightResumePrompt,
  buildWorkspaceKanbanRunningResumePrompt,
} from "../model/kanbanHandoffPrompts";
import {
  assertKanbanFinalizationState,
  buildKanbanSchedulerFiles,
  buildMissingSessionReconciliationRequest,
  normalizeKanbanStartHitlGates,
} from "../model/kanbanScheduler";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../prompts/kanbanDispatcherPrompt";
import { renderWorkspaceSideSessionPrompt } from "../prompts/sideSessionPrompt";
import { buildTaskPiRpcShellContext } from "../../../lib/piRpcShellContext";

import type { KanbanRunCapabilities } from "../application/runCapabilities";
export const kanbanRunCodecs: KanbanRunCapabilities["codecs"] = {
  assertStarted: assertKanbanImplementationStartPersisted,
  assertFinalized: assertKanbanFinalizationState,
  buildFiles: buildKanbanSchedulerFiles,
  traceCheckpoint: appendTraceCheckpoint,
  reconciliation: buildMissingSessionReconciliationRequest,
  normalizeGates: normalizeKanbanStartHitlGates,
  dispatcherPrompt: renderWorkspaceSingleCardDispatcherPrompt,
  sideSessionPrompt: renderWorkspaceSideSessionPrompt,
  shellContext: buildTaskPiRpcShellContext,
  parseMetadata: parseKanbanJsonContent,
  prompts: {
    cleanResume: buildWorkspaceKanbanCleanSessionResumePrompt,
    interruptedResume: buildWorkspaceKanbanInterruptedResumePrompt,
    preflightResume: buildWorkspaceKanbanPreflightResumePrompt,
    runningResume: buildWorkspaceKanbanRunningResumePrompt,
  },
};
