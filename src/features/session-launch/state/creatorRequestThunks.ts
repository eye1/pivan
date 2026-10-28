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

export const reconcileCreatorRequests = createAsyncThunk<void, { workspaceRoot: string }>(
  "guidedTaskCreation/reconcileRequests",
  async ({ workspaceRoot }, { dispatch, getState }) => {
    const current = () => (getState() as RootState).workspace.summary?.root === workspaceRoot;
    for (const request of await pendingCreatorRequests()) {
      if (!current() || request.workspaceRoot !== workspaceRoot) continue;
      const claim = { sessionId: request.rpcSessionId, requestId: request.id };
      const claimed = await creatorRequestOperation(claim, "claim");
      if (claimed.status !== "claimed" || !claimed.creatorSessionId) continue;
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
        const launched = await dispatch(
          startGuidedCreateTaskSession({
            intake,
            sessionOverrides: input.planningOverrides,
            implementationOverrides: input.implementationOverrides,
            delegation: { claim, rpcSessionId: claimed.creatorSessionId, workspaceRoot },
          }),
        ).unwrap();
        await creatorRequestOperation(claim, "started");
        if (!current()) continue;
        dispatch(
          notificationPush({
            id: `creator-request-${request.id}`,
            type: "info",
            message: `Create task · ${input.epicId} is ready in a background AI session. Open it to attend clarification. No ticket publication is implied.`,
            openCreator: {
              workspaceRoot,
              rpcSessionId: launched.rpcSessionId,
              cockpitSessionId: launched.cockpitSessionId,
            },
          }),
        );
      } catch {
        await creatorRequestOperation(claim, launchAttempted ? "uncertain" : "rejected").catch(
          () => {},
        );
        if (current())
          dispatch(
            notificationPush({
              id: `creator-request-${request.id}`,
              type: "warning",
              message: `Creator request ${request.id} ${launchAttempted ? "has an uncertain outcome" : "was rejected before launch"}. Inspect ${claimed.creatorSessionId} and the retained request; do not blindly retry. Check current epic/preset and app/runtime compatibility, or use New AI Session → Create task after reconciliation.`,
            }),
          );
      }
    }
  },
);
