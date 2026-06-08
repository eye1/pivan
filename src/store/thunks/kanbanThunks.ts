import { createAsyncThunk } from "@reduxjs/toolkit";
import type { TaskSummary } from "../../types";
import {
  createWorkspaceFile,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../../services/workspace";
import {
  buildKanbanTransitionFiles,
  type KanbanTransitionRequest,
} from "../../lib/kanbanTransition";
import {
  buildKanbanGuardrailUpdateFiles,
  type KanbanGuardrailUpdateRequest,
} from "../../lib/kanbanGuardrails";
import { formatError } from "../../lib/format";
import {
  assertKanbanFinalizationState,
  buildKanbanResumeDispatcherPrompt,
  buildKanbanSchedulerFiles,
  buildMissingSessionReconciliationRequest,
  buildSingleCardDispatcherPrompt,
  createSchedulerRunId,
  deriveSingleCardDispatcherEligibility,
  type KanbanSchedulerRunState,
} from "../../lib/kanbanScheduler";
import {
  piRpcFindSessionPathByName,
  piRpcLoadSessionActivity,
  piRpcSendAbort,
  piRpcSendInput,
  piRpcSendRaw,
  piRpcStartSession,
} from "../../services/piRpc";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../slices/harnessSlice";
import {
  activityLoaded,
  initialPromptSent,
  sessionConnected,
  sessionConnecting,
  turnRunning,
  userInputSent,
} from "../slices/piRpcSlice";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";
import { processTaskActivatedForLivePiRpcSession } from "./harnessThunks";
import { refreshWorkspaceSummary } from "./workspaceThunks";

function formatTimestamp(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function formatDeadline(date = new Date()) {
  return formatTimestamp(new Date(date.getTime() + 30 * 60 * 1000));
}

function kanbanPiSessionName(task: TaskSummary, runId: string) {
  return `${task.id} ${runId} ${task.slug}`;
}

function kanbanPiSessionTabLabel(task: TaskSummary) {
  return `${task.id} ${task.slug}`;
}

function kanbanPiSessionContext(task: TaskSummary, runId: string) {
  const epicFolder = task.path.match(/\/epics\/([^/]+)\//)?.[1] ?? null;
  const epicId = epicFolder?.match(/^(E\d+)/)?.[1] ?? null;
  return {
    runId,
    epicId,
    taskId: task.id,
    taskSlug: task.slug,
    taskPath: task.path,
  };
}

function extractRpcSessionId(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === "none") return null;
  return trimmed.split(" ")[0] || null;
}

function versionFilePath(task: TaskSummary, fileName: string) {
  if (!task.latestVersion) {
    throw new Error(`Task ${task.id} has no active version folder.`);
  }
  return `${task.path}/${task.latestVersion}/${fileName}`;
}

async function readOptionalWorkspaceFile(path: string) {
  try {
    return await readWorkspaceFile(path);
  } catch {
    return null;
  }
}

async function writeKanbanAndTrace({
  task,
  kanbanContent,
  traceContent,
  existingKanbanContent,
  verifyFinalization = false,
}: {
  task: TaskSummary;
  kanbanContent: string;
  traceContent: string;
  existingKanbanContent: string | null;
  verifyFinalization?: boolean;
}) {
  const kanbanPath = versionFilePath(task, "kanban.md");
  const tracePath = versionFilePath(task, "trace.md");
  if (existingKanbanContent === null) {
    await createWorkspaceFile(`${task.path}/${task.latestVersion}`, "kanban.md", kanbanContent);
  } else {
    await writeWorkspaceFile(kanbanPath, kanbanContent);
  }
  await writeWorkspaceFile(tracePath, traceContent);
  if (verifyFinalization) {
    assertKanbanFinalizationState(await readWorkspaceFile(kanbanPath));
  }
}

export const applyKanbanTransition = createAsyncThunk<
  void,
  { task: TaskSummary; request: KanbanTransitionRequest }
>("kanban/applyTransition", async ({ task, request }, { dispatch, rejectWithValue }) => {
  try {
    const kanbanPath = versionFilePath(task, "kanban.md");
    const tracePath = versionFilePath(task, "trace.md");
    const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
    const existingTraceContent = await readWorkspaceFile(tracePath);
    const built = buildKanbanTransitionFiles({
      task,
      metadata: task.kanban ?? null,
      existingKanbanContent,
      existingTraceContent,
      request,
      timestamp: formatTimestamp(),
    });

    await writeKanbanAndTrace({
      task,
      existingKanbanContent,
      kanbanContent: built.kanbanContent,
      traceContent: built.traceContent,
    });
    await dispatch(refreshWorkspaceSummary()).unwrap();
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    const message = formatError(error, "apply Kanban transition");
    dispatch(workspaceErrorSet(message));
    return rejectWithValue(message);
  }
});

export const applyKanbanGuardrailUpdate = createAsyncThunk<
  void,
  { task: TaskSummary; request: KanbanGuardrailUpdateRequest }
>("kanban/applyGuardrailUpdate", async ({ task, request }, { dispatch, rejectWithValue }) => {
  try {
    const kanbanPath = versionFilePath(task, "kanban.md");
    const tracePath = versionFilePath(task, "trace.md");
    const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
    const existingTraceContent = await readWorkspaceFile(tracePath);
    const built = buildKanbanGuardrailUpdateFiles({
      task,
      metadata: task.kanban ?? null,
      existingKanbanContent,
      existingTraceContent,
      request,
      timestamp: formatTimestamp(),
    });

    await writeKanbanAndTrace({
      task,
      existingKanbanContent,
      kanbanContent: built.kanbanContent,
      traceContent: built.traceContent,
    });
    await dispatch(refreshWorkspaceSummary()).unwrap();
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    const message = formatError(error, "apply Kanban guardrail update");
    dispatch(workspaceErrorSet(message));
    return rejectWithValue(message);
  }
});

export const startKanbanSchedulerDispatcher = createAsyncThunk<void, { task: TaskSummary }>(
  "kanban/startSchedulerDispatcher",
  async ({ task }, { dispatch, rejectWithValue }) => {
    try {
      const eligibility = deriveSingleCardDispatcherEligibility(task);
      if (!eligibility.eligible) {
        throw new Error(eligibility.reasons.join(" "));
      }

      const kanbanPath = versionFilePath(task, "kanban.md");
      const tracePath = versionFilePath(task, "trace.md");
      const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      const existingTraceContent = await readWorkspaceFile(tracePath);
      const timestamp = formatTimestamp();
      const deadline = formatDeadline();
      const runId = createSchedulerRunId();
      const attempt = (task.kanban?.scheduler?.attempt ?? 0) + 1;
      const controller = "gui-kanban-one-click";

      const starting = buildKanbanSchedulerFiles({
        task,
        existingKanbanContent,
        existingTraceContent,
        timestamp,
        request: {
          runState: "preflight",
          runId,
          attempt,
          controller,
          taskPath: task.path,
          version: task.latestVersion,
          deadline,
          nextAction: "One-click task run is starting a Pi session.",
          resumePrompt: `Resume ${task.id} by opening the linked Pi session for task run ${runId}.`,
          evidence: `One-click task run preflight passed for ${task.id}.`,
          traceSummary: `One-click Kanban task run ${runId} passed preflight and is starting a Pi RPC session.`,
        },
      });

      await writeKanbanAndTrace({
        task,
        existingKanbanContent,
        kanbanContent: starting.kanbanContent,
        traceContent: starting.traceContent,
      });
      await dispatch(refreshWorkspaceSummary()).unwrap();

      const rpcSessionId = `kanban-task-${runId}`;
      const sessionName = kanbanPiSessionName(task, runId);
      const sessionLabel = kanbanPiSessionTabLabel(task);
      const prompt = buildSingleCardDispatcherPrompt({
        task,
        metadata: task.kanban ?? null,
        runId,
        deadline,
      });

      dispatch(sessionConnecting(rpcSessionId));
      const cockpitSessionId = await piRpcStartSession(rpcSessionId, prompt);
      await piRpcSendRaw(
        rpcSessionId,
        JSON.stringify({ type: "set_session_name", name: sessionName }),
      );
      dispatch(
        initialPromptSent({
          sessionId: rpcSessionId,
          text: prompt,
          source: "kanban-dispatcher",
          runId,
          taskPath: task.path,
          cockpitSessionId,
        }),
      );
      dispatch(sessionConnected(rpcSessionId));
      dispatch(
        piRpcSessionRegistered({
          cockpitSessionId,
          rpcSessionId,
          label: sessionLabel,
          context: kanbanPiSessionContext(task, runId),
        }),
      );
      dispatch(userLiveSessionChanged(cockpitSessionId));
      await dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: task.path })).unwrap();

      const persistedSessionPath = await piRpcFindSessionPathByName(sessionName);
      const latestKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      const latestTraceContent = await readWorkspaceFile(tracePath);
      const running = buildKanbanSchedulerFiles({
        task,
        existingKanbanContent: latestKanbanContent,
        existingTraceContent: latestTraceContent,
        timestamp: formatTimestamp(),
        request: {
          runState: "running",
          runId,
          attempt,
          controller,
          taskPath: task.path,
          version: task.latestVersion,
          piSession: `${rpcSessionId} cockpit:${cockpitSessionId}`,
          piSessionName: sessionName,
          piSessionPath: persistedSessionPath,
          deadline,
          lastOutcome: "Pi RPC session started",
          nextAction:
            "One Pi session is active for this task. Watch the Pi session panel/cockpit for progress.",
          resumePrompt: `Resume ${task.id} by opening cockpit session ${cockpitSessionId} / Pi RPC session ${rpcSessionId} for one-click task run ${runId}.`,
          evidence: `Pi RPC cockpit session ${cockpitSessionId} started for one-click task run ${runId} and was selected as the live cockpit session.`,
          traceSummary: `One-click Kanban task run ${runId} started Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId}.`,
        },
      });

      await writeKanbanAndTrace({
        task,
        existingKanbanContent: latestKanbanContent,
        kanbanContent: running.kanbanContent,
        traceContent: running.traceContent,
      });
      await dispatch(refreshWorkspaceSummary()).unwrap();
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      const message = formatError(error, "start Kanban task run");
      dispatch(workspaceErrorSet(message));
      return rejectWithValue(message);
    }
  },
);

export const resumeKanbanSchedulerDispatcher = createAsyncThunk<void, { task: TaskSummary }>(
  "kanban/resumeSchedulerDispatcher",
  async ({ task }, { dispatch, rejectWithValue }) => {
    try {
      const scheduler = task.kanban?.scheduler;
      if (!scheduler?.runId || !scheduler.piSession) {
        throw new Error("Task has no recorded Kanban scheduler session to resume.");
      }

      const kanbanPath = versionFilePath(task, "kanban.md");
      const tracePath = versionFilePath(task, "trace.md");
      const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      const existingTraceContent = await readWorkspaceFile(tracePath);
      const timestamp = formatTimestamp();
      const deadline = formatDeadline();
      const runId = scheduler.runId;
      const attempt = scheduler.attempt ?? 1;
      const controller = scheduler.controller ?? "gui-kanban-one-click";
      const previousPiSession = scheduler.piSession;
      const sessionName = scheduler.piSessionName ?? kanbanPiSessionName(task, runId);
      const sessionLabel = kanbanPiSessionTabLabel(task);
      const sessionPath =
        scheduler.piSessionPath ?? (await piRpcFindSessionPathByName(sessionName));
      if (!sessionPath) {
        throw new Error(`Could not locate preserved Pi session file for run ${runId}.`);
      }
      const rpcSessionId = `kanban-task-${runId}-resume-${attempt + 1}`;
      const reconciliationRequest = buildMissingSessionReconciliationRequest({ task, timestamp });
      const prompt = buildKanbanResumeDispatcherPrompt({
        task,
        metadata: task.kanban ?? null,
        runId,
        deadline,
        previousPiSession,
        sessionPath,
        rpcSessionId,
      });
      const resumeInput = `resume\n\n${prompt}`;

      dispatch(sessionConnecting(rpcSessionId));
      const cockpitSessionId = await piRpcStartSession(rpcSessionId);
      await piRpcSendRaw(
        rpcSessionId,
        JSON.stringify({ type: "set_session_name", name: sessionName }),
      );
      const history = await piRpcLoadSessionActivity(sessionPath);
      dispatch(activityLoaded({ sessionId: rpcSessionId, entries: history.entries }));
      await piRpcSendRaw(rpcSessionId, JSON.stringify({ type: "resume_session", sessionPath }));
      dispatch(sessionConnected(rpcSessionId));
      dispatch(userInputSent({ sessionId: rpcSessionId, text: resumeInput }));
      dispatch(turnRunning(rpcSessionId));
      await piRpcSendInput(rpcSessionId, resumeInput);
      dispatch(
        piRpcSessionRegistered({
          cockpitSessionId,
          rpcSessionId,
          label: sessionLabel,
          context: kanbanPiSessionContext(task, runId),
        }),
      );
      dispatch(userLiveSessionChanged(cockpitSessionId));
      await dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: task.path })).unwrap();

      const built = buildKanbanSchedulerFiles({
        task,
        existingKanbanContent,
        existingTraceContent,
        timestamp,
        request: {
          runState: "running",
          runId,
          attempt,
          controller,
          taskPath: task.path,
          version: task.latestVersion,
          piSession: `${rpcSessionId} cockpit:${cockpitSessionId}`,
          piSessionName: sessionName,
          piSessionPath: sessionPath,
          continuationOf: previousPiSession,
          deadline,
          stopReason: reconciliationRequest?.lastOutcome ?? scheduler.stopReason,
          lastOutcome: `Resumed preserved Pi session file ${sessionPath} for run ${runId} in clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId}.`,
          nextAction:
            "Preserved Pi session is resumed in a clean GUI Pi shell with a literal `resume` command; continue from canonical task files.",
          resumePrompt: `Resume ${task.id} by opening clean GUI Pi session ${rpcSessionId}; the resume button sends \`resume\` plus dispatcher context after switching to ${sessionPath}, then the agent should read checklist.md, plan.md, trace.md, and kanban.md.`,
          evidence: `Clean GUI Pi RPC cockpit session ${cockpitSessionId} resumed preserved Pi session file ${sessionPath} and sent \`resume\` via Pi RPC input; previous GUI link ${previousPiSession}.`,
          traceSummary: `Resumed preserved Pi session for Kanban run ${runId}: clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} switched to ${sessionPath}.`,
        },
      });

      await writeKanbanAndTrace({
        task,
        existingKanbanContent,
        kanbanContent: built.kanbanContent,
        traceContent: built.traceContent,
      });
      await dispatch(refreshWorkspaceSummary()).unwrap();
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      const message = formatError(error, "resume Kanban task run");
      dispatch(workspaceErrorSet(message));
      return rejectWithValue(message);
    }
  },
);

export const recordKanbanSchedulerDispatcherOutcome = createAsyncThunk<
  void,
  { task: TaskSummary; runState: KanbanSchedulerRunState; outcome: string }
>(
  "kanban/recordSchedulerDispatcherOutcome",
  async ({ task, runState, outcome }, { dispatch, rejectWithValue }) => {
    try {
      const scheduler = task.kanban?.scheduler;
      const runId = scheduler?.runId ?? createSchedulerRunId();
      const attempt = scheduler?.attempt ?? 1;
      const controller = scheduler?.controller ?? "gui-kanban-dispatcher";
      const rpcSessionId = extractRpcSessionId(scheduler?.piSession);
      const isStopState =
        runState === "cancelled" || runState === "timeout" || runState === "failed";

      if (isStopState && rpcSessionId) {
        await piRpcSendAbort(rpcSessionId);
      }

      const kanbanPath = versionFilePath(task, "kanban.md");
      const tracePath = versionFilePath(task, "trace.md");
      const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      const existingTraceContent = await readWorkspaceFile(tracePath);
      const timestamp = formatTimestamp();
      const normalizedOutcome = outcome.trim() || runState;
      const built = buildKanbanSchedulerFiles({
        task,
        existingKanbanContent,
        existingTraceContent,
        timestamp,
        request: {
          runState,
          runId,
          attempt,
          controller,
          piSession: scheduler?.piSession ?? "none",
          deadline: scheduler?.deadline ?? "none",
          stopRequested: isStopState,
          stopReason: isStopState ? normalizedOutcome : scheduler?.stopReason,
          lastOutcome: normalizedOutcome,
          nextAction:
            runState === "succeeded"
              ? "Review dispatcher handoff evidence and transition the card manually if appropriate."
              : "Operator review required before another dispatcher workflow run.",
          resumePrompt: `Resume ${task.id} from dispatcher workflow run ${runId}: ${normalizedOutcome}`,
          evidence: `Dispatcher outcome recorded at ${timestamp}: ${normalizedOutcome}`,
          traceSummary: `Single-card dispatcher workflow run ${runId} recorded outcome ${runState}: ${normalizedOutcome}.`,
        },
      });

      await writeKanbanAndTrace({
        task,
        existingKanbanContent,
        kanbanContent: built.kanbanContent,
        traceContent: built.traceContent,
        verifyFinalization: built.kanbanContent.includes("**Run state:** succeeded"),
      });
      await dispatch(refreshWorkspaceSummary()).unwrap();
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      const message = formatError(error, "record Kanban dispatcher workflow outcome");
      dispatch(workspaceErrorSet(message));
      return rejectWithValue(message);
    }
  },
);
