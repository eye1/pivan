import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  pendingCreatorRequests,
  creatorRequestOperation,
} from "../../../services/taskCreateSession";
import { scanCurrentWorkspace } from "../../../services/workspace";
import {
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskIntake,
} from "../../../lib/guidedTaskCreation";
import { isEpicTaskTemplateId } from "../domain/epicTaskTemplates";
import { listEpicTaskTemplates } from "../adapters/epicTaskTemplates";
import { startGuidedCreateTaskSession } from "../../../store/thunks/guidedTaskCreationThunks";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import type { RootState } from "../../../store/store";
import type { CreatorResult } from "../../../services/taskCreateSession";

/** Wording follows the native settlement, never the attempted operation alone. */
function creatorWarning(id: string, session: string, settled: CreatorResult | null) {
  const outcome =
    settled?.status === "rejected"
      ? "was not launched (rejected before launch)"
      : settled?.status === "started"
        ? "started, but its launch reported an error"
        : settled
          ? "has an uncertain outcome"
          : "has an unrecorded outcome";
  // Native settlement messages are fixed, secret-free strings; bound them anyway.
  const detail = typeof settled?.message === "string" ? ` ${settled.message.slice(0, 300)}` : "";
  return `Creator request ${id} ${outcome}.${detail} Inspect ${session} and the retained request; do not blindly retry. Check current epic/preset and app/runtime compatibility, or use New AI Session → Create task after reconciliation.`;
}

export const reconcileCreatorRequests = createAsyncThunk<void, { workspaceRoot: string }>(
  "guidedTaskCreation/reconcileRequests",
  async ({ workspaceRoot }, { dispatch, getState }) => {
    const current = () => (getState() as RootState).workspace.summary?.root === workspaceRoot;
    for (const request of await pendingCreatorRequests()) {
      if (!current() || request.workspaceRoot !== workspaceRoot) continue;
      const claim = { sessionId: request.rpcSessionId, requestId: request.id };
      // One refused claim (e.g. its origin was revoked meanwhile) must not hide the rest;
      // the next pending poll observes its native settlement.
      const claimed = await creatorRequestOperation(claim, "claim").catch(() => null);
      if (claimed?.status !== "claimed" || !claimed.creatorSessionId) continue;
      let launchAttempted = false;
      try {
        const workspace = await scanCurrentWorkspace();
        if (!current() || workspace?.root !== workspaceRoot)
          throw new Error("Creator workspace changed.");
        const input = request.input;
        const category = input.taskType ?? "general";
        const catalog = isEpicTaskTemplateId(category)
          ? await listEpicTaskTemplates(workspaceRoot, input.epicId)
          : null;
        if (!current()) throw new Error("Creator workspace changed.");
        const intake: GuidedCreateTaskIntake = {
          idea: input.idea,
          category: category as GuidedCreateTaskIntake["category"],
          target: { mode: "existing", epicId: input.epicId },
          frictionLookbackSessions: input.frictionLookbackSessions ?? undefined,
          autostartImplementation: input.autostartImplementation === true,
          ...(catalog
            ? { epicTemplate: catalog.templates.find((template) => template.id === category) }
            : {}),
        };
        const validation = validateGuidedCreateTaskIntake(intake, workspace);
        if (!validation.valid) throw new Error(validation.errors.join(" "));
        launchAttempted = true;
        await dispatch(
          startGuidedCreateTaskSession({
            intake,
            sessionOverrides: input.planningOverrides,
            implementationOverrides: input.implementationOverrides,
            delegation: { claim, rpcSessionId: claimed.creatorSessionId, workspaceRoot },
          }),
        ).unwrap();
        await creatorRequestOperation(claim, "started");
      } catch {
        const settled = await creatorRequestOperation(
          claim,
          launchAttempted ? "uncertain" : "rejected",
        ).catch(() => null);
        if (current())
          dispatch(
            notificationPush({
              id: `creator-request-${request.id}`,
              type: "warning",
              message: creatorWarning(request.id, claimed.creatorSessionId, settled),
            }),
          );
      }
    }
  },
);
