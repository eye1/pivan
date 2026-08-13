import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { PiRpcDiffPayload, WorkspaceSummary } from "../../types";
import { canonicalizeDiffPath, diffRecordFromPiRpcPayload } from "../../lib/diffRecords";
import { fileEdited, taskActivated } from "../slices/harnessSlice";
import { diffRecordUpserted } from "../slices/diffRecordsSlice";
import { taskRemembered, sessionCleared, cockpitContentLoaded } from "../slices/sessionsSlice";
import { findTaskForPath, joinPath } from "../../parsers";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../../services/workspace";
import {
  piRpcSendRawAndWaitForResponsePayload,
  piRpcUpdateSessionShellContext,
} from "../../services/piRpc";
import { buildTaskPiRpcShellContext } from "../../lib/piRpcShellContext";
import { tabsRefreshedFromDisk } from "../slices/tabsSlice";
import { persistGuidedCreatePlanningSessionCost } from "./kanbanCostThunks";
import { refreshWorkspaceSummary } from "./workspaceThunks";
import { isGuidedCreateTaskSessionReference } from "../../lib/piSessionTaskAssociation";
import { validateGuidedTaskCreationEvidence } from "../../lib/guidedTaskCreationAssociation";

export const processPiRpcFileEdited = createAsyncThunk<
  void,
  {
    sessionId: number;
    filePath: string;
    diffPayload: PiRpcDiffPayload;
    rpcSessionId?: string;
    toolCallId?: string;
    toolName?: string;
  }
>(
  "harness/processPiRpcFileEdited",
  async (
    { sessionId, filePath, diffPayload, rpcSessionId, toolCallId, toolName },
    { dispatch, getState },
  ) => {
    const now = Date.now();
    const state = getState() as RootState;
    const turnId =
      state.harness.sessionActivity[sessionId]?.currentTurnId ?? `turn-${sessionId}-${now}`;
    const workspaceRoot = state.workspace.summary?.root ?? null;
    const canonicalPath = canonicalizeDiffPath(filePath, workspaceRoot);
    const record = diffRecordFromPiRpcPayload({
      sessionId,
      rpcSessionId,
      turnId,
      path: canonicalPath,
      workspaceRoot,
      now,
      diffPayload,
      toolCallId,
      toolName,
    });
    dispatch(diffRecordUpserted(record));
    dispatch(fileEdited({ sessionId, filePaths: [canonicalPath], now, diffRecordId: record.id }));
    await dispatch(refreshTouchedFiles([canonicalPath])).unwrap();

    const cockpitSession = (getState() as RootState).sessions.byId[sessionId];
    const cockpitArtifactPaths = [
      cockpitSession?.cockpitChecklistPath,
      cockpitSession?.cockpitTracePath,
      cockpitSession?.cockpitFrictionPath,
      cockpitSession?.cockpitPlanPath,
      cockpitSession?.cockpitTechSpecPath,
    ].filter((path): path is string => path !== null && path !== undefined);
    const cockpitPathsToRefresh = cockpitArtifactPaths.includes(canonicalPath)
      ? cockpitArtifactPaths
      : [canonicalPath];
    await dispatch(
      refreshCockpitContentForTouchedFiles({
        sessionId,
        filePaths: cockpitPathsToRefresh,
      }),
    ).unwrap();
  },
);

function resolveTaskActivationTargetSessionId(
  state: RootState,
  sessionId: number | undefined,
): number | null {
  if (sessionId !== undefined) return sessionId;

  const liveSessionId = state.harness.liveCockpitSessionId;
  if (liveSessionId === null || liveSessionId === undefined) return null;

  const registeredSessionIds = state.harness.piRpcSessionIds;
  if (!registeredSessionIds.includes(liveSessionId)) return null;

  // A watcher-only .lock event has no originating Pi RPC session. In a
  // multi-session cockpit, falling back to whichever session is currently
  // selected can show another worker's task. Keep single-session compatibility,
  // but require explicit session provenance once more than one Pi RPC session is
  // registered.
  if (registeredSessionIds.length > 1) return null;

  return liveSessionId;
}

export const processGuidedTaskCreationEvidence = createAsyncThunk<
  void,
  {
    sessionId: number;
    rpcSessionId: string;
    toolName: string;
    toolInput: unknown;
    resultContent: string;
    isError: boolean;
  }
>("harness/processGuidedTaskCreationEvidence", async (payload, { dispatch, getState }) => {
  const state = getState() as RootState;
  if (!state.harness.piRpcSessionIds.includes(payload.sessionId)) return;
  if (state.harness.piRpcSessionIdByCockpitId[payload.sessionId] !== payload.rpcSessionId) return;
  if (
    !isGuidedCreateTaskSessionReference({
      rpcSessionId: payload.rpcSessionId,
      label: state.harness.piRpcSessionLabelByCockpitId[payload.sessionId],
    })
  ) {
    return;
  }

  const workspace = await dispatch(refreshWorkspaceSummary()).unwrap();
  if (!workspace) return;

  const currentState = getState() as RootState;
  if (currentState.harness.piRpcSessionIdByCockpitId[payload.sessionId] !== payload.rpcSessionId) {
    return;
  }
  const evidence = validateGuidedTaskCreationEvidence({
    workspace,
    toolName: payload.toolName,
    toolInput: payload.toolInput,
    resultContent: payload.resultContent,
    isError: payload.isError,
  });
  if (!evidence) return;

  const taskMatch = findTaskForPath(workspace, evidence.taskPath)?.task;
  dispatch(sessionCleared(payload.sessionId));
  dispatch(
    taskRemembered({
      sessionId: payload.sessionId,
      taskPath: taskMatch?.path ?? evidence.taskPath,
    }),
  );
  void piRpcUpdateSessionShellContext(
    payload.rpcSessionId,
    taskMatch ? buildTaskPiRpcShellContext(taskMatch) : { taskPath: evidence.taskPath },
  ).catch(() => {});
  void piRpcSendRawAndWaitForResponsePayload(
    payload.rpcSessionId,
    JSON.stringify({ type: "get_session_stats" }),
    ["get_session_stats"],
    3_000,
  )
    .then((response) => {
      const stats = response.data as { cost?: number } | null;
      if (typeof stats?.cost !== "number") return;
      void dispatch(
        persistGuidedCreatePlanningSessionCost({
          cockpitSessionId: payload.sessionId,
          rpcSessionId: payload.rpcSessionId,
          taskPath: taskMatch?.path ?? evidence.taskPath,
          cost: stats.cost,
        }),
      );
    })
    .catch(() => {});
  await dispatch(loadCockpitContent({ sessionId: payload.sessionId }))
    .unwrap()
    .catch(() => {});
});

export const processTaskActivatedForLivePiRpcSession = createAsyncThunk<
  void,
  { taskPath: string; filePaths?: string[]; sessionId?: number }
>(
  "harness/processTaskActivatedForLivePiRpcSession",
  async ({ taskPath, filePaths = [], sessionId }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const hasExplicitSessionProvenance = sessionId !== undefined;
    const targetSessionId = resolveTaskActivationTargetSessionId(state, sessionId);
    if (targetSessionId === null) return;
    if (!state.harness.piRpcSessionIds.includes(targetSessionId)) return;

    const explicitContext = state.harness.piRpcSessionContextByCockpitId?.[targetSessionId] ?? null;
    if (explicitContext && explicitContext.taskPath !== taskPath && !hasExplicitSessionProvenance) {
      return;
    }

    if (
      !explicitContext &&
      isGuidedCreateTaskSessionReference({
        rpcSessionId: state.harness.piRpcSessionIdByCockpitId?.[targetSessionId],
        label: state.harness.piRpcSessionLabelByCockpitId?.[targetSessionId],
      })
    ) {
      dispatch(sessionCleared(targetSessionId));
      return;
    }

    if (filePaths.length > 0) {
      await dispatch(refreshTouchedFiles(filePaths)).unwrap();
    }

    let workspaceSnapshot: WorkspaceSummary | null = state.workspace.summary;
    const result = await dispatch(refreshWorkspaceSummary())
      .unwrap()
      .catch(() => null);
    workspaceSnapshot = result ?? workspaceSnapshot;
    if (!workspaceSnapshot) return;

    const taskMatch = findTaskForPath(workspaceSnapshot, taskPath);
    dispatch(sessionCleared(targetSessionId));
    const rememberedTaskPath = taskMatch?.task.path ?? taskPath;
    dispatch(
      taskRemembered({
        sessionId: targetSessionId,
        taskPath: rememberedTaskPath,
      }),
    );
    const rpcSessionId = (getState() as RootState).harness.piRpcSessionIdByCockpitId?.[
      targetSessionId
    ];
    if (rpcSessionId) {
      void piRpcUpdateSessionShellContext(
        rpcSessionId,
        taskMatch ? buildTaskPiRpcShellContext(taskMatch.task) : { taskPath: rememberedTaskPath },
      ).catch(() => {});
    }
    dispatch(taskActivated({ sessionId: targetSessionId }));

    await dispatch(loadCockpitContent({ sessionId: targetSessionId }))
      .unwrap()
      .catch(() => {});
  },
);

const cockpitLoadGenerationBySession = new Map<number, number>();

const loadCockpitContent = createAsyncThunk<void, { sessionId: number }>(
  "harness/loadCockpitContent",
  async ({ sessionId }, { dispatch, getState }) => {
    const generation = (cockpitLoadGenerationBySession.get(sessionId) ?? 0) + 1;
    cockpitLoadGenerationBySession.set(sessionId, generation);

    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    const session = state.sessions.byId[sessionId];
    const taskPath = session?.taskPath;
    if (!taskPath || !workspace) return;

    const task = findTaskForPath(workspace, taskPath)?.task;
    if (!task) return;

    const checklistPath = joinPath(task.path, "checklist.md");
    const tracePath = joinPath(task.path, "trace.md");
    const frictionPath = joinPath(task.path, "friction.md");
    const planPath = joinPath(task.path, "plan.md");
    const techSpecPath = joinPath(task.path, "tech-spec.md");

    const [checklistContent, traceContent, frictionContent, planContent, techSpecContent] =
      await Promise.all([
        readWorkspaceFile(checklistPath).catch(() => ""),
        readWorkspaceFile(tracePath).catch(() => null),
        readWorkspaceFile(frictionPath).catch(() => null),
        readWorkspaceFile(planPath).catch(() => null),
        readWorkspaceFile(techSpecPath).catch(() => null),
      ]);

    const currentSession = (getState() as RootState).sessions.byId[sessionId];
    if (
      cockpitLoadGenerationBySession.get(sessionId) !== generation ||
      !currentSession ||
      currentSession.taskPath !== taskPath
    ) {
      return;
    }

    dispatch(
      cockpitContentLoaded({
        sessionId,
        checklistPath,
        checklistContent,
        tracePath,
        traceContent,
        frictionPath,
        frictionContent,
        planPath,
        planContent,
        techSpecPath,
        techSpecContent,
      }),
    );
  },
);

const cockpitRefreshGenerationBySession = new Map<number, number>();

export const refreshCockpitContentForTouchedFiles = createAsyncThunk<
  void,
  { sessionId: number; filePaths: string[] }
>("harness/refreshCockpitIfTouched", async ({ sessionId, filePaths }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const session = state.sessions.byId[sessionId];
  if (!session) return;

  const generation = (cockpitRefreshGenerationBySession.get(sessionId) ?? 0) + 1;
  cockpitRefreshGenerationBySession.set(sessionId, generation);

  const touchedSet = new Set(filePaths);
  const checklistHit = session.cockpitChecklistPath && touchedSet.has(session.cockpitChecklistPath);
  const traceHit = session.cockpitTracePath && touchedSet.has(session.cockpitTracePath);
  const frictionHit = session.cockpitFrictionPath && touchedSet.has(session.cockpitFrictionPath);
  const planHit = session.cockpitPlanPath && touchedSet.has(session.cockpitPlanPath);
  const techSpecHit = session.cockpitTechSpecPath && touchedSet.has(session.cockpitTechSpecPath);

  if (!checklistHit && !traceHit && !frictionHit && !planHit && !techSpecHit) return;

  const [checklistContent, traceContent, frictionContent, planContent, techSpecContent] =
    await Promise.all([
      checklistHit && session.cockpitChecklistPath
        ? readWorkspaceFile(session.cockpitChecklistPath).catch(
            () => session.cockpitChecklistContent,
          )
        : Promise.resolve(session.cockpitChecklistContent),
      traceHit && session.cockpitTracePath
        ? readWorkspaceFile(session.cockpitTracePath).catch(() => session.cockpitTraceContent)
        : Promise.resolve(session.cockpitTraceContent),
      frictionHit && session.cockpitFrictionPath
        ? readWorkspaceFile(session.cockpitFrictionPath).catch(() => session.cockpitFrictionContent)
        : Promise.resolve(session.cockpitFrictionContent),
      planHit && session.cockpitPlanPath
        ? readWorkspaceFile(session.cockpitPlanPath).catch(() => session.cockpitPlanContent)
        : Promise.resolve(session.cockpitPlanContent),
      techSpecHit && session.cockpitTechSpecPath
        ? readWorkspaceFile(session.cockpitTechSpecPath).catch(() => null)
        : Promise.resolve(session.cockpitTechSpecContent),
    ]);

  const currentSession = (getState() as RootState).sessions.byId[sessionId];
  if (
    cockpitRefreshGenerationBySession.get(sessionId) !== generation ||
    !currentSession ||
    currentSession.cockpitChecklistPath !== session.cockpitChecklistPath ||
    currentSession.cockpitTracePath !== session.cockpitTracePath ||
    currentSession.cockpitFrictionPath !== session.cockpitFrictionPath ||
    currentSession.cockpitPlanPath !== session.cockpitPlanPath ||
    currentSession.cockpitTechSpecPath !== session.cockpitTechSpecPath
  ) {
    return;
  }

  dispatch(
    cockpitContentLoaded({
      sessionId,
      checklistPath: session.cockpitChecklistPath,
      checklistContent: checklistContent!,
      tracePath: session.cockpitTracePath,
      traceContent,
      frictionPath: session.cockpitFrictionPath,
      frictionContent,
      planPath: session.cockpitPlanPath,
      planContent,
      techSpecPath: session.cockpitTechSpecPath,
      techSpecContent,
    }),
  );
});

const refreshTouchedFiles = createAsyncThunk<void, string[]>(
  "harness/refreshTouchedFiles",
  async (filePaths, { dispatch, getState }) => {
    const state = getState() as RootState;
    const openTabs = Object.values(state.tabs.byId);
    const touchedSet = new Set(filePaths);
    const touchedOpenTabs = openTabs.filter((tab) => touchedSet.has(tab.path));

    const refreshed = await Promise.all(
      touchedOpenTabs.map(async (tab) => {
        if (tab.isImage) return { ...tab, imageUrl: await readWorkspaceAssetDataUrl(tab.path) };
        if (!tab.isReadOnly && tab.isDirty) return tab;
        try {
          const content = await readWorkspaceFile(tab.path);
          return { ...tab, content, savedContent: content, isDirty: false };
        } catch {
          return tab;
        }
      }),
    );

    if (refreshed.length > 0) {
      dispatch(tabsRefreshedFromDisk(refreshed));
    }
  },
);
