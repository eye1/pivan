import { createSelector } from "@reduxjs/toolkit";
import { projectTaskArtifacts } from "../domain/artifactProjection";
import type { RootState } from "../../../store/store";
import { selectTurns } from "../../../store/selectors/harnessSelectors";
import { getSessionFiles } from "../domain/cockpit";
import { isGuidedCreateTaskSessionReference } from "../../../lib/piSessionTaskAssociation";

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

export const selectCockpitArtifactView = createSelector(
  [
    selectCockpitChecklist,
    selectCockpitTrace,
    selectCockpitFriction,
    selectCockpitPlan,
    selectCockpitTechSpec,
  ],
  (checklist, trace, friction, plan, techSpec) =>
    projectTaskArtifacts({ checklist, trace, friction, plan, techSpec }),
);

// ---------------------------------------------------------------------------
// Cockpit diff auto-select policy (T065)
// ---------------------------------------------------------------------------

const selectCockpitSourceRoots = createSelector(
  [(s: RootState) => s.workspace.summary?.repositoriesRoot ?? null],
  (repositoriesRoot) => ({ repositoriesRoot }),
);

export const selectCockpitSessionFiles = createSelector(
  [selectTurns, selectCockpitSourceRoots],
  (turns, sourceRoots) => getSessionFiles(turns, { sourceRoots }),
);

export const selectCockpitSessionFilesIncludingHarness = createSelector(
  [selectTurns, selectCockpitSourceRoots],
  (turns, sourceRoots) => getSessionFiles(turns, { includeHarnessReviewPaths: true, sourceRoots }),
);
