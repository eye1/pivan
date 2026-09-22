import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { PiRpcDiffPayload, WorkspaceSummary } from "../../types";
import { canonicalizeDiffPath, diffRecordFromPiRpcPayload } from "../../lib/diffRecords";
import { fileEdited, taskActivated, piRpcSessionLabelChanged } from "../slices/harnessSlice";
import { createdTaskSessionName } from "../../lib/piSessionName";
import { renameCreatedTaskSession } from "../../features/session-launch/adapters/sessionNaming";
import { diffRecordUpserted } from "../slices/diffRecordsSlice";
import {
  taskRemembered,
  sessionCleared,
  cockpitContentLoaded,
  taskCreationDeliveryRecorded,
} from "../slices/sessionsSlice";
import { taskCreatedSnapshot, type TaskCreatedReceipt } from "../../services/taskCreated";
import { notificationPush, notificationDismiss } from "../slices/uiPrefsSlice";
import { findTaskForPath, joinPath } from "../../parsers/index";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../../services/workspace";
import {
  piRpcSendRawAndWaitForResponsePayload,
  piRpcUpdateSessionShellContext,
} from "../../services/piRpc";
import { buildTaskPiRpcShellContext } from "../../lib/piRpcShellContext";
import { tabsRefreshedFromDisk } from "../slices/tabsSlice";
import { persistGuidedCreatePlanningSessionCost } from "../../features/kanban/state/kanbanCostThunks";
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
  // Historical-only compatibility. A rejected current receipt never falls back to Bash parsing.
  if (state.sessions.taskCreationByRpcId?.[payload.rpcSessionId]?.capable) return;
  if (!state.sessions.taskCreationByRpcId?.[payload.rpcSessionId]) {
    const capability = await taskCreatedSnapshot(payload.rpcSessionId).catch(() => null);
    if (!capability || capability.capable) return;
  }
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
  if (
    currentState.harness.piRpcSessionIdByCockpitId[payload.sessionId] !== payload.rpcSessionId ||
    currentState.sessions.taskCreationByRpcId?.[payload.rpcSessionId]?.capable ||
    currentState.sessions.byId[payload.sessionId]?.taskPath !==
      state.sessions.byId[payload.sessionId]?.taskPath
  ) {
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

  await dispatch(assignCreatedTask({ ...payload, taskPath: evidence.taskPath })).unwrap();
});

const assignCreatedTask = createAsyncThunk<
  void,
  { sessionId: number; rpcSessionId: string; taskPath: string; recordPlanningCost?: boolean }
>("harness/assignCreatedTask", async (payload, { dispatch, getState }) => {
  const workspace = (getState() as RootState).workspace.summary;
  if (!workspace) return;
  const taskMatch = findTaskForPath(workspace, payload.taskPath)?.task;
  dispatch(sessionCleared(payload.sessionId));
  dispatch(
    taskRemembered({ sessionId: payload.sessionId, taskPath: taskMatch?.path ?? payload.taskPath }),
  );
  const reportEffectFailure = (effect: string) =>
    dispatch(
      notificationPush({
        id: `task-created-${payload.sessionId}-${effect}`,
        type: "warning",
        message: `Task-created assignment succeeded, but ${effect} could not be refreshed for this session.`,
      }),
    );
  void piRpcUpdateSessionShellContext(
    payload.rpcSessionId,
    taskMatch ? buildTaskPiRpcShellContext(taskMatch) : { taskPath: payload.taskPath },
  ).catch(() => reportEffectFailure("shell context"));
  if (payload.recordPlanningCost !== false)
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
            taskPath: taskMatch?.path ?? payload.taskPath,
            cost: stats.cost,
          }),
        );
      })
      .catch(() => reportEffectFailure("planning cost"));
  await dispatch(loadCockpitContent({ sessionId: payload.sessionId }))
    .unwrap()
    .catch(() => reportEffectFailure("task artifacts"));
});

const processTaskCreatedReceipt = createAsyncThunk<
  void,
  {
    sessionId: number;
    rpcSessionId: string;
    receipt: TaskCreatedReceipt;
    acknowledgedSequence: number;
  }
>(
  "harness/processTaskCreatedReceipt",
  async ({ sessionId, rpcSessionId, receipt, acknowledgedSequence }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const previous = state.sessions.taskCreationByRpcId?.[rpcSessionId];
    if (
      !previous?.capable ||
      !state.harness.piRpcSessionIds.includes(sessionId) ||
      state.harness.piRpcSessionIdByCockpitId[sessionId] !== rpcSessionId
    )
      return;
    if (
      receipt.workspaceRoot !== state.workspace.summary?.root ||
      receipt.schemaVersion !== 1 ||
      receipt.type !== "task-created"
    )
      return;
    if (previous.origin && previous.origin !== receipt.origin) return;
    if (receipt.sequence <= (previous.sequence ?? 0)) return;
    if (previous.pendingEventId === receipt.eventId && (previous.attempts ?? 0) >= 30) return;
    const startingTask = state.sessions.byId[sessionId]?.taskPath ?? null;
    const delivery = {
      ...previous,
      origin: receipt.origin,
      pendingEventId: receipt.eventId,
      attempts: previous.pendingEventId === receipt.eventId ? (previous.attempts ?? 0) + 1 : 1,
      status: "pending-task-visibility",
    };
    dispatch(taskCreationDeliveryRecorded({ rpcSessionId, delivery }));
    const workspace = await dispatch(refreshWorkspaceSummary())
      .unwrap()
      .catch(() => null);
    const current = getState() as RootState;
    if (
      current.harness.piRpcSessionIdByCockpitId[sessionId] !== rpcSessionId ||
      current.workspace.summary?.root !== receipt.workspaceRoot ||
      (current.sessions.byId[sessionId]?.taskPath ?? null) !== startingTask
    )
      return;
    if ((current.sessions.taskCreationByRpcId?.[rpcSessionId]?.sequence ?? 0) >= receipt.sequence)
      return;
    const taskPath = joinPath(receipt.workspaceRoot, receipt.taskPath);
    const task = workspace ? findTaskForPath(workspace, taskPath)?.task : null;
    if (!task || task.path !== taskPath || task.id !== receipt.taskId) {
      if (delivery.attempts >= 30) {
        dispatch(
          taskCreationDeliveryRecorded({
            rpcSessionId,
            delivery: { ...delivery, status: "recovery-exhausted" },
          }),
        );
        dispatch(
          notificationPush({
            id: `task-created-${receipt.eventId}`,
            type: "warning",
            message: `Task-created ${receipt.taskId}: workspace visibility recovery exhausted (${receipt.eventId.slice(0, 12)}). Resume the originating session after refreshing the workspace.`,
          }),
        );
      }
      return;
    }
    // Explicit task switching wins over late/replayed creation, including after artifact clear.
    const switched =
      startingTask !== null && startingTask !== previous.taskPath && startingTask !== taskPath;
    dispatch(
      taskCreationDeliveryRecorded({
        rpcSessionId,
        delivery: {
          capable: true,
          cockpitSessionId: sessionId,
          channelDiagnostic: previous.channelDiagnostic,
          origin: receipt.origin,
          eventId: receipt.eventId,
          sequence: receipt.sequence,
          taskPath,
          status: switched ? "stale-after-task-switch" : "accepted",
        },
      }),
    );
    if (!switched) {
      await dispatch(
        assignCreatedTask({
          sessionId,
          rpcSessionId,
          taskPath,
          recordPlanningCost: receipt.sequence > acknowledgedSequence,
        }),
      ).unwrap();
      const match = findTaskForPath(workspace!, taskPath);
      if (!match) return;
      await renameCreatedTaskSession(
        rpcSessionId,
        createdTaskSessionName(match.epic.id, task.id, task.slug),
        () => {
          const latest = getState() as RootState;
          return (
            latest.workspace.summary?.root === receipt.workspaceRoot &&
            latest.harness.piRpcSessionIds.includes(sessionId) &&
            latest.harness.piRpcSessionIdByCockpitId[sessionId] === rpcSessionId &&
            latest.sessions.byId[sessionId]?.taskPath === taskPath &&
            latest.sessions.taskCreationByRpcId?.[rpcSessionId]?.eventId === receipt.eventId
          );
        },
        (label) => dispatch(piRpcSessionLabelChanged({ cockpitSessionId: sessionId, label })),
      ).catch(() =>
        dispatch(
          notificationPush({
            id: `task-created-name-${sessionId}`,
            type: "warning",
            message: `Task-created ${task.id}: assignment succeeded, but the session name could not be confirmed (${receipt.eventId.slice(0, 12)}).`,
          }),
        ),
      );
    }
  },
);

export const reconcileTaskCreatedReceipts = createAsyncThunk<
  boolean,
  { sessionId: number; rpcSessionId: string }
>(
  "harness/reconcileTaskCreatedReceipts",
  async ({ sessionId, rpcSessionId }, { dispatch, getState }) => {
    const known = (getState() as RootState).sessions.taskCreationByRpcId?.[rpcSessionId];
    const snapshot = await taskCreatedSnapshot(rpcSessionId, known);
    const state = getState() as RootState;
    if (state.harness.piRpcSessionIdByCockpitId[sessionId] !== rpcSessionId) return true;
    const retained = state.sessions.taskCreationByRpcId?.[rpcSessionId];
    const previous = retained?.origin && retained.origin !== snapshot.origin ? undefined : retained;
    const channelDiagnostic = snapshot.diagnostics.join("; ") || undefined;
    const status = previous?.status ?? "awaiting-publication";
    if (
      !previous ||
      previous.capable !== snapshot.capable ||
      previous.channelDiagnostic !== channelDiagnostic
    ) {
      dispatch(
        taskCreationDeliveryRecorded({
          rpcSessionId,
          delivery: {
            ...previous,
            cockpitSessionId: sessionId,
            origin: snapshot.origin ?? undefined,
            capable: snapshot.capable,
            channelDiagnostic,
            status,
          },
        }),
      );
      if (previous?.channelDiagnostic !== channelDiagnostic)
        dispatch(notificationDismiss(`task-created-channel-${sessionId}`));
      if (channelDiagnostic)
        dispatch(
          notificationPush({
            id: `task-created-channel-${sessionId}`,
            type: "warning",
            message: `Task-created delivery: ${channelDiagnostic}`,
          }),
        );
    }
    // A reconnect projects the latest publication, not every historical intermediate task.
    for (const receipt of snapshot.receipts.slice(-1)) {
      await dispatch(
        processTaskCreatedReceipt({
          sessionId,
          rpcSessionId,
          receipt,
          acknowledgedSequence: snapshot.acknowledgedSequence,
        }),
      ).unwrap();
    }
    return snapshot.capable;
  },
);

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
      !hasExplicitSessionProvenance &&
      isGuidedCreateTaskSessionReference({
        rpcSessionId: state.harness.piRpcSessionIdByCockpitId?.[targetSessionId],
        label: state.harness.piRpcSessionLabelByCockpitId?.[targetSessionId],
      })
    ) {
      // Ambiguous watcher evidence must not clear an authoritative creation assignment.
      const rpcId = state.harness.piRpcSessionIdByCockpitId[targetSessionId];
      if (!state.sessions.taskCreationByRpcId?.[rpcId]?.capable)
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
