import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { PiRpcDiffPayload } from "../../types/piRpcDiff";
import { activateCockpitTask } from "../../features/cockpit/application/taskActivation";
import {
  createCockpitArtifactReads,
  type ArtifactReadCapabilities,
} from "../../features/cockpit/application/artifactReads";
import { canonicalizeDiffPath, diffRecordFromPiRpcPayload } from "../../shared/diffRecords";
import { fileEdited, taskActivated, piRpcSessionLabelChanged } from "../slices/harnessSlice";
import { createdTaskSessionName } from "../../lib/piSessionName";
import { renameCreatedTaskSession } from "../../features/session-launch/adapters/sessionNaming";
import { diffRecordUpserted } from "../slices/diffRecordsSlice";
import { comparisonInvalidated } from "../../features/git/state/gitSlice";
import {
  taskRemembered,
  sessionCleared,
  cockpitContentLoaded,
  taskCreationDeliveryRecorded,
} from "../slices/sessionsSlice";
import {
  acknowledgeTaskCreated,
  taskCreatedSnapshot,
  type TaskCreatedReceipt,
} from "../../services/taskCreated";
import { notificationPush, notificationDismiss } from "../slices/uiPrefsSlice";
import { findTaskForPath } from "../../features/workspace/model/project-tree";
import { joinPath } from "../../parsers/path-helpers";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../../services/workspace";
import {
  piRpcSendRawAndWaitForResponsePayload,
  piRpcUpdateSessionShellContext,
} from "../../services/piRpc";
import { buildTaskPiRpcShellContext } from "../../lib/piRpcShellContext";
import { tabsRefreshedFromDisk } from "../../features/editor/state/tabsSlice";
import { persistGuidedCreatePlanningSessionCost } from "../../features/kanban/state/kanbanCostThunks";
import { refreshWorkspaceSummary } from "../../features/workspace";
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
    // Reuse only a new accepted origin-bound edit fact. Tool/file duplicates
    // already share this captured-history identity; they must not reacquire Git.
    if (
      !state.diffRecords.byId[record.id] &&
      rpcSessionId &&
      state.harness.piRpcSessionIds.includes(sessionId) &&
      state.harness.piRpcSessionIdByCockpitId[sessionId] === rpcSessionId
    )
      dispatch(comparisonInvalidated(canonicalPath));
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
  { capable: boolean; outstanding: boolean },
  { sessionId: number; rpcSessionId: string; excluded?: string[] }
>(
  "harness/reconcileTaskCreatedReceipts",
  async ({ sessionId, rpcSessionId, excluded }, { dispatch, getState }) => {
    const snapshot = await taskCreatedSnapshot(rpcSessionId);
    const state = getState() as RootState;
    if (state.harness.piRpcSessionIdByCockpitId[sessionId] !== rpcSessionId)
      return { capable: false, outstanding: false };
    const retained = state.sessions.taskCreationByRpcId?.[rpcSessionId];
    const previous = retained?.origin && retained.origin !== snapshot.origin ? undefined : retained;
    const published = new Set(snapshot.receipts.map((receipt) => receipt.eventId));
    const pendingDiagnostics = (snapshot.pendingPublications ?? [])
      .filter((pending) => pending.state !== "published" && !published.has(pending.requestId))
      .map(
        (pending) =>
          `Publication ${pending.state}: ${pending.taskPath} (${pending.requestId.slice(0, 12)}); owner ${pending.owner}, handoff ${pending.handoff}. Safe preparation is not publication or Start. ${pending.message}`,
      );
    const channelDiagnostic =
      [...snapshot.diagnostics, ...pendingDiagnostics].join("; ") || undefined;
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
      if (excluded?.includes(receipt.eventId)) continue;
      await dispatch(
        processTaskCreatedReceipt({
          sessionId,
          rpcSessionId,
          receipt,
          acknowledgedSequence: snapshot.acknowledgedSequence,
        }),
      ).unwrap();
    }
    const current = getState() as RootState;
    const accepted = current.sessions.taskCreationByRpcId?.[rpcSessionId];
    // Explicit ack tail, including recovery after assignment-before-ack failure.
    // Baseline-excluded IDs never acquire acknowledgment authority.
    if (
      accepted?.origin &&
      accepted.eventId &&
      !excluded?.includes(accepted.eventId) &&
      accepted.origin === snapshot.origin &&
      current.workspace.summary?.root === state.workspace.summary?.root &&
      current.harness.piRpcSessionIdByCockpitId[sessionId] === rpcSessionId
    ) {
      await acknowledgeTaskCreated(rpcSessionId, accepted.origin, accepted.eventId);
    }
    return {
      capable: snapshot.capable,
      outstanding:
        accepted?.status === "pending-task-visibility" ||
        snapshot.diagnostics.length > 0 ||
        pendingDiagnostics.length > 0,
    };
  },
);

export const processTaskActivatedForLivePiRpcSession = createAsyncThunk<
  void,
  { taskPath: string; filePaths?: string[]; sessionId?: number }
>(
  "harness/processTaskActivatedForLivePiRpcSession",
  async ({ taskPath, filePaths = [], sessionId }, { dispatch, getState }) => {
    const startingState = getState() as RootState;
    await activateCockpitTask(
      { taskPath, filePaths, sessionId },
      {
        resolveOrigin: (requestedId) => {
          const targetId = resolveTaskActivationTargetSessionId(startingState, requestedId);
          if (targetId === null || !startingState.harness.piRpcSessionIds.includes(targetId))
            return null;
          const rpcId = startingState.harness.piRpcSessionIdByCockpitId[targetId];
          return {
            sessionId: targetId,
            rpcSessionId: rpcId,
            explicitTaskPath:
              startingState.harness.piRpcSessionContextByCockpitId?.[targetId]?.taskPath ?? null,
            guidedCreate: isGuidedCreateTaskSessionReference({
              rpcSessionId: rpcId,
              label: startingState.harness.piRpcSessionLabelByCockpitId?.[targetId],
            }),
            receiptCapable: Boolean(startingState.sessions.taskCreationByRpcId?.[rpcId]?.capable),
          };
        },
        isCurrentOrigin: ({ sessionId: targetId, rpcSessionId }) => {
          const current = getState() as RootState;
          return (
            current.harness.piRpcSessionIds.includes(targetId) &&
            current.harness.piRpcSessionIdByCockpitId[targetId] === rpcSessionId
          );
        },
        clear: (targetId) => {
          dispatch(sessionCleared(targetId));
        },
        refreshTouchedFiles: async (paths) => {
          await dispatch(refreshTouchedFiles(paths)).unwrap();
        },
        refreshTask: async (path) => {
          const workspace =
            (await dispatch(refreshWorkspaceSummary())
              .unwrap()
              .catch(() => null)) ?? startingState.workspace.summary;
          if (!workspace) return null;
          const match = findTaskForPath(workspace, path);
          const rememberedPath = match?.task.path ?? path;
          return {
            taskPath: rememberedPath,
            shellContext: match
              ? buildTaskPiRpcShellContext(match.task)
              : { taskPath: rememberedPath },
          };
        },
        remember: (targetId, path) => {
          dispatch(taskRemembered({ sessionId: targetId, taskPath: path }));
        },
        updateShellContext: piRpcUpdateSessionShellContext,
        activated: (targetId) => {
          dispatch(taskActivated({ sessionId: targetId }));
        },
        loadArtifacts: async (targetId) => {
          await dispatch(loadCockpitContent({ sessionId: targetId })).unwrap();
        },
      },
    );
  },
);

const cockpitReads = createCockpitArtifactReads();

function artifactReadCapabilities(
  getState: () => unknown,
  publish: ArtifactReadCapabilities["publish"],
): ArtifactReadCapabilities {
  return {
    session: (sessionId) => {
      const state = getState() as RootState;
      const session = state.sessions.byId[sessionId];
      if (!session) return null;
      return {
        taskPath: session.taskPath,
        rpcSessionId: state.harness.piRpcSessionIdByCockpitId[sessionId] ?? null,
        registered: state.harness.piRpcSessionIds.includes(sessionId),
        artifacts: {
          checklistPath: session.cockpitChecklistPath,
          checklistContent: session.cockpitChecklistContent,
          tracePath: session.cockpitTracePath,
          traceContent: session.cockpitTraceContent,
          frictionPath: session.cockpitFrictionPath,
          frictionContent: session.cockpitFrictionContent,
          planPath: session.cockpitPlanPath,
          planContent: session.cockpitPlanContent,
          techSpecPath: session.cockpitTechSpecPath,
          techSpecContent: session.cockpitTechSpecContent,
        },
      };
    },
    resolveTaskPath: (taskPath) => {
      const workspace = (getState() as RootState).workspace.summary;
      return workspace ? (findTaskForPath(workspace, taskPath)?.task.path ?? null) : null;
    },
    readFile: readWorkspaceFile,
    publish,
  };
}

export const loadCockpitContent = createAsyncThunk<void, { sessionId: number }>(
  "harness/loadCockpitContent",
  async ({ sessionId }, { dispatch, getState }) =>
    cockpitReads.load(
      sessionId,
      artifactReadCapabilities(getState, (id, artifacts) => {
        dispatch(cockpitContentLoaded({ sessionId: id, ...artifacts }));
      }),
    ),
);

export const refreshCockpitContentForTouchedFiles = createAsyncThunk<
  void,
  { sessionId: number; filePaths: string[] }
>("harness/refreshCockpitIfTouched", async ({ sessionId, filePaths }, { dispatch, getState }) =>
  cockpitReads.refresh(
    sessionId,
    filePaths,
    artifactReadCapabilities(getState, (id, artifacts) => {
      dispatch(cockpitContentLoaded({ sessionId: id, ...artifacts }));
    }),
  ),
);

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
