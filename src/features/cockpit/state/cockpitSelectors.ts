import { createSelector } from "@reduxjs/toolkit";
import { projectTaskArtifacts } from "../domain/artifactProjection";
import type { RootState } from "../../../store/store";
import { isGuidedCreateTaskSessionReference } from "../../session-launch/adapters/taskAssociation";
import { deriveKanbanCard, retainTaskBriefs } from "../../kanban/model/kanbanBoard";
import { findTaskForPath } from "../../workspace/model/project-tree";

const EMPTY_EXPLICIT_SESSION_CONTEXT_BY_ID = {};

export const selectCockpitTaskPath = createSelector(
  [
    (s: RootState) => s.harness.liveCockpitSessionId,
    (s: RootState) =>
      s.harness.piRpcSessionContextByCockpitId ?? EMPTY_EXPLICIT_SESSION_CONTEXT_BY_ID,
    (s: RootState) => s.sessions.byId,
  ],
  (liveSid, explicitContextById, byId) => {
    if (liveSid === null) return null;
    return byId[liveSid]?.taskPath ?? explicitContextById[liveSid]?.taskPath ?? null;
  },
);

const selectWorkspaceSummary = (state: RootState) => state.workspace.summary;

export const selectCockpitTaskEntry = createSelector(
  [selectCockpitTaskPath, selectWorkspaceSummary],
  (taskPath, summary) =>
    taskPath && summary ? (findTaskForPath(summary, taskPath) ?? null) : null,
);

export const selectCockpitKanbanCard = createSelector(
  [selectCockpitTaskPath, selectWorkspaceSummary, selectCockpitTaskEntry],
  (taskPath, summary, entry) => {
    if (!taskPath || !summary) return null;
    retainTaskBriefs(summary.epics);
    return entry ? deriveKanbanCard(entry.epic, entry.task) : null;
  },
);

export const selectCockpitCreateRequest = createSelector(
  [
    (s: RootState) => s.harness.liveCockpitSessionId,
    selectCockpitTaskPath,
    (s: RootState) => {
      const id = s.harness.liveCockpitSessionId;
      return id === null ? undefined : s.harness.piRpcSessionLaunchIdentityByCockpitId?.[id];
    },
    (s: RootState) => {
      const id = s.harness.liveCockpitSessionId;
      const rpcId = id === null ? undefined : s.harness.piRpcSessionIdByCockpitId[id];
      return (rpcId ? s.piRpc.sessions[rpcId]?.activityIdentityGeneration : undefined) ?? 0;
    },
  ],
  (sessionId, taskPath, identity, generation) => {
    if (sessionId === null || taskPath || identity?.role !== "creator") return null;
    const intake = identity.createIntake;
    return intake?.activityIdentityGeneration === generation ? { sessionId, intake } : null;
  },
);

export const selectCockpitIsPlanning = createSelector(
  [
    (s: RootState) => s.harness.liveCockpitSessionId,
    selectCockpitTaskPath,
    (s: RootState) => s.harness.piRpcSessionIdByCockpitId ?? EMPTY_EXPLICIT_SESSION_CONTEXT_BY_ID,
    (s: RootState) =>
      s.harness.piRpcSessionLabelByCockpitId ?? EMPTY_EXPLICIT_SESSION_CONTEXT_BY_ID,
  ],
  (liveSid, taskPath, rpcSessionIdByCockpitId, labelByCockpitId) =>
    liveSid !== null &&
    Boolean(taskPath) &&
    isGuidedCreateTaskSessionReference({
      rpcSessionId: rpcSessionIdByCockpitId[liveSid],
      label: labelByCockpitId[liveSid],
    }),
);

export const selectCockpitChecklist = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    if (liveSid === null) return { path: null, content: "" };
    const session = byId[liveSid];
    return {
      path: session?.cockpitChecklistPath ?? null,
      content: session?.cockpitChecklistContent ?? "",
    };
  },
);

export const selectCockpitTrace = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    if (liveSid === null) return { path: null, content: null };
    const session = byId[liveSid];
    return {
      path: session?.cockpitTracePath ?? null,
      content: session?.cockpitTraceContent ?? null,
    };
  },
);

export const selectCockpitFriction = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    if (liveSid === null) return { path: null, content: null };
    const session = byId[liveSid];
    return {
      path: session?.cockpitFrictionPath ?? null,
      content: session?.cockpitFrictionContent ?? null,
    };
  },
);

export const selectCockpitPlan = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    if (liveSid === null) return { path: null, content: null };
    const session = byId[liveSid];
    return {
      path: session?.cockpitPlanPath ?? null,
      content: session?.cockpitPlanContent ?? null,
    };
  },
);

export const selectCockpitTechSpec = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    if (liveSid === null) return { path: null, content: null };
    const session = byId[liveSid];
    return {
      path: session?.cockpitTechSpecPath ?? null,
      content: session?.cockpitTechSpecContent ?? null,
    };
  },
);

const selectCockpitReview = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    const session = liveSid === null ? undefined : byId[liveSid];
    return {
      path: session?.cockpitReviewPath ?? null,
      content: session?.cockpitReviewContent ?? null,
    };
  },
);

export const selectCockpitArtifactView = createSelector(
  [
    selectCockpitChecklist,
    selectCockpitTrace,
    selectCockpitFriction,
    selectCockpitPlan,
    selectCockpitTechSpec,
    selectCockpitReview,
  ],
  (checklist, trace, friction, plan, techSpec, review) =>
    projectTaskArtifacts({ checklist, trace, friction, plan, techSpec, review }),
);
