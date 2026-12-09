import { createAsyncThunk } from "@reduxjs/toolkit";
import { updateKanbanPlanningSessionCostContent } from "../model/kanbanMetadataWriter";
import { isGuidedCreateTaskSessionReference } from "../../session-launch/adapters/taskAssociation";
import { readWorkspaceFile, writeWorkspaceFile } from "../../../services/workspace";
import type { RootState } from "../../../store/store";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { refreshWorkspaceSummary } from "../../workspace";

async function readOptionalWorkspaceFile(path: string) {
  try {
    return await readWorkspaceFile(path);
  } catch {
    return null;
  }
}

function formatKanbanIsoTimestamp(date = new Date()) {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export const persistGuidedCreatePlanningSessionCost = createAsyncThunk<
  void,
  { cockpitSessionId: number; rpcSessionId: string; cost: number; taskPath?: string | null }
>(
  "kanban/persistGuidedCreatePlanningSessionCost",
  async ({ cockpitSessionId, rpcSessionId, cost, taskPath }, { dispatch, getState }) => {
    const state = getState() as RootState;
    if (!state.harness.piRpcSessionIds.includes(cockpitSessionId)) return;
    if (state.harness.piRpcSessionIdByCockpitId[cockpitSessionId] !== rpcSessionId) return;
    if (
      !isGuidedCreateTaskSessionReference({
        rpcSessionId,
        label: state.harness.piRpcSessionLabelByCockpitId[cockpitSessionId],
      })
    ) {
      return;
    }

    const rememberedTaskPath = state.sessions.byId[cockpitSessionId]?.taskPath ?? null;
    const targetTaskPath = taskPath ?? rememberedTaskPath;
    if (!targetTaskPath) return;
    if (rememberedTaskPath && taskPath && rememberedTaskPath !== taskPath) return;

    const kanbanPath = `${targetTaskPath}/kanban.json`;
    const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
    if (existingKanbanContent === null) return;
    const nextKanbanContent = updateKanbanPlanningSessionCostContent({
      existingKanbanContent,
      cost,
      timestamp: formatKanbanIsoTimestamp(),
    });
    if (nextKanbanContent === null || nextKanbanContent === existingKanbanContent) return;

    await writeWorkspaceFile(kanbanPath, nextKanbanContent, existingKanbanContent);
    await dispatch(refreshWorkspaceSummary()).unwrap();
    dispatch(workspaceErrorSet(null));
  },
);
