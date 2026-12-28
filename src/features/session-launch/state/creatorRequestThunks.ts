import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  pendingCreatorRequests,
  creatorRequestOperation,
} from "../../../services/taskCreateSession";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { validateGuidedCreateTaskIntake } from "../model/guidedCreateTaskIntake";
import type { GuidedCreateTaskIntake } from "../prompts/guidedTaskCreation";
import { isEpicTaskTemplateId } from "../domain/epicTaskTemplates";
import { listEpicTaskTemplates } from "../adapters/epicTaskTemplates";
import { startGuidedCreateTaskSession } from "./guidedTaskCreationThunks";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import type { RootState } from "../../../store/store";
import type { CreatorResult } from "../../../services/taskCreateSession";

function creatorWarning(
  id: string,
  session: string,
  settled: CreatorResult | null,
  reason?: string,
) {
  if (settled?.status === "model-refused")
    return (
      settled.message ??
      `Creator request ${id} stopped before sending the prompt. A new request is safe.`
    );
  const outcome =
    settled?.status === "rejected"
      ? "was not launched (rejected before launch)"
      : settled?.status === "started"
        ? "started, but its launch reported an error"
        : settled
          ? "has an uncertain outcome"
          : "has an unrecorded outcome";
  const message =
    reason ?? (typeof settled?.message === "string" ? settled.message.slice(0, 300) : "");
  const detail = message ? ` ${message}` : "";
  return `Creator request ${id} ${outcome}.${detail} Inspect ${session} and the retained request; do not blindly retry. Check current epic/preset and app/runtime compatibility, or use New AI Session → Create task after reconciliation.`;
}

export const reconcileCreatorRequests = createAsyncThunk<void, { workspaceRoot: string }>(
  "guidedTaskCreation/reconcileRequests",
  async ({ workspaceRoot }, { dispatch, getState }) => {
    const current = () => (getState() as RootState).workspace.summary?.root === workspaceRoot;
    for (const request of await pendingCreatorRequests()) {
      if (!current() || request.workspaceRoot !== workspaceRoot) continue;
      const claim = { sessionId: request.rpcSessionId, requestId: request.id };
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
          proposedSlug: input.slug ?? undefined,
          category: category as GuidedCreateTaskIntake["category"],
          epicId: input.epicId,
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
            delegation: {
              claim,
              rpcSessionId: claimed.creatorSessionId,
              workspaceRoot,
              brief: input.brief ?? undefined,
            },
          }),
        ).unwrap();
        await creatorRequestOperation(claim, "started");
      } catch (error) {
        const failure = error && typeof error === "object" ? error : null;
        const reason =
          failure &&
          "modelRefused" in failure &&
          "message" in failure &&
          typeof failure.message === "string"
            ? failure.message
            : undefined;
        const modelRefused =
          reason && failure && "modelRefused" in failure && failure.modelRefused === true;
        const settled = await (
          modelRefused
            ? creatorRequestOperation(claim, "model-refused", reason)
            : creatorRequestOperation(claim, launchAttempted ? "uncertain" : "rejected")
        ).catch(() => null);
        if (!launchAttempted && settled?.status === "rejected" && settled.refusedDuringHelperWait)
          continue;
        if (current())
          dispatch(
            notificationPush({
              id: `creator-request-${request.id}`,
              type: "warning",
              message: creatorWarning(request.id, claimed.creatorSessionId, settled, reason),
            }),
          );
      }
    }
  },
);
