import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { CockpitDiffSelection } from "../../types";
import { selectTurns } from "./harnessSelectors";
import { getSessionFiles } from "../../lib/cockpit";
import { isGuidedCreateTaskSessionReference } from "../../lib/piSessionTaskAssociation";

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

export function deriveDesiredCockpitDiff(
  files: ReturnType<typeof getSessionFiles>,
  currentSelection: CockpitDiffSelection | null,
  followLatest: boolean,
): CockpitDiffSelection | null {
  if (files.length === 0) return null;

  const newestSelection = { path: files[0].path };
  if (!currentSelection) return newestSelection;

  const currentStillValid = files.some((file) => file.path === currentSelection.path);
  if (!currentStillValid) return newestSelection;

  if (followLatest) return newestSelection;

  return currentSelection;
}

/**
 * Pure derivation of the desired cockpit diff selection given current state:
 * - No session files → null
 * - Current selection invalid/absent → newest edited file
 * - Follow-latest enabled → newest edited file
 * - Manual pinned selection → keep the selected session file
 */
