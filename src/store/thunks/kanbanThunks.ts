import { createAsyncThunk } from "@reduxjs/toolkit";
import { kanbanStartClaim, taskReadyOperation } from "../../services/taskReady";
import { taskSuccessorOperation } from "../../services/taskSuccessor";
import { taskStartOperation, type TaskStartClaim } from "../../services/taskStart";
import { LIVE_COCKPIT_TAB_ID, type KanbanMetadata, type TaskSummary } from "../../types";
import {
  createWorkspaceFile,
  scanCurrentWorkspace,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../../services/workspace";
import {
  assertKanbanImplementationStartPersisted,
  updateKanbanSchedulerSessionCostContent,
} from "../../lib/kanbanMetadataWriter";
import { formatError } from "../../lib/format";
import { formatTaskPiSessionLabel } from "../../lib/piSessionTaskLabel";
import { assertSuccessfulPiNameResponse, confirmedPiSessionName } from "../../lib/piSessionName";
import {
  applyDefaultPiModelPreference,
  formatPiModelLabel,
} from "../../features/session-launch/adapters/defaultModel";
import {
  applyDefaultPiThinkingLevelPreference,
  applyPiThinkingLevelForActiveModel,
} from "../../features/session-launch/adapters/defaultThinking";
import {
  buildWorkspaceKanbanCleanSessionResumePrompt,
  buildWorkspaceKanbanInterruptedResumePrompt,
  buildWorkspaceKanbanPreflightResumePrompt,
  buildWorkspaceKanbanRunningResumePrompt,
} from "../../promptTemplates/kanbanHandoffPrompts";
import {
  assertKanbanFinalizationState,
  buildKanbanSchedulerFiles,
  buildMissingSessionReconciliationRequest,
  createSchedulerRunId,
  normalizeKanbanStartHitlGates,
  type KanbanStartHitlGates,
  type KanbanStartSessionOverrides,
  type KanbanStartNavigationOptions,
} from "../../lib/kanbanScheduler";
import { deriveSingleCardDispatcherEligibility } from "../../features/kanban/index";
import { renderWorkspaceSingleCardDispatcherPrompt } from "../../promptTemplates/kanbanDispatcherPrompt";
import { buildTaskPiRpcShellContext } from "../../lib/piRpcShellContext";
import {
  piRpcBuildKanbanSessionPath,
  piRpcLoadSessionActivity,
  piRpcResolveSessionPath,
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
  piRpcSendRawAndWaitForResponsePayload,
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
} from "../../features/session-interaction/state/piRpcSlice";
import type { PiRpcActivityEntry } from "../../shared/piActivity";
import { userTabActivated } from "../slices/tabsSlice";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
  workspaceErrorSet,
} from "../slices/uiPrefsSlice";
import { processTaskActivatedForLivePiRpcSession } from "./harnessThunks";
import { refreshWorkspaceSummary } from "./workspaceThunks";
import type { RootState } from "../store";

function formatTimestamp(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function kanbanPiSessionName(task: TaskSummary, _runId: string) {
  return formatTaskPiSessionLabel(task);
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

function taskFilePath(task: TaskSummary, fileName: string) {
  return `${task.path}/${fileName}`;
}

async function readOptionalWorkspaceFile(path: string) {
  try {
    return await readWorkspaceFile(path);
  } catch {
    return null;
  }
}

function formatPiRpcStateModelLabel(
  model: { provider?: string; id?: string; modelId?: string } | null | undefined,
) {
  if (!model?.provider) return null;
  const modelId = model.id ?? model.modelId;
  return modelId ? `${model.provider}/${modelId}` : null;
}

async function resolveCurrentPiExecutionModel(sessionId: string, fallbackReason: string) {
  try {
    const response = await piRpcSendRawAndWaitForResponsePayload(
      sessionId,
      JSON.stringify({ type: "get_state" }),
      ["get_state"],
      3_000,
    );
    const data = response.data as {
      model?: { provider?: string; id?: string; modelId?: string } | null;
    };
    const modelLabel = formatPiRpcStateModelLabel(data?.model);
    if (modelLabel) return `${modelLabel} (Pi current model)`;
    return `Pi default/configured model — unresolved (${fallbackReason}; get_state returned no model)`;
  } catch (error) {
    return `Pi default/configured model — unresolved (${fallbackReason}; ${formatError(
      error,
      "read current Pi model",
    )})`;
  }
}

type KanbanResumeAutoPromptDecision = {
  shouldSend: boolean;
  reason: string;
};

function meaningfulResumeActivityEntry(entry: PiRpcActivityEntry): PiRpcActivityEntry | null {
  if (entry.type === "status") return null;
  if (entry.type === "text" && entry.delta.trim().length === 0) return null;
  if (entry.type === "thinking" && entry.delta.trim().length === 0) return null;
  if (entry.type === "user-input" && entry.text.trim().length === 0) return null;
  return entry;
}

function shouldSuppressResumeAutoPrompt(entry: PiRpcActivityEntry): boolean {
  if (entry.type === "text") return true;
  if (entry.type === "question") return true;
  return entry.type === "compact" && entry.originalType === "text";
}

function deriveKanbanResumeAutoPromptDecision(
  entries: PiRpcActivityEntry[],
): KanbanResumeAutoPromptDecision {
  const latestMeaningful = [...entries].reverse().find(meaningfulResumeActivityEntry);
  if (!latestMeaningful) {
    return { shouldSend: true, reason: "no meaningful preserved-session activity was available" };
  }
  if (shouldSuppressResumeAutoPrompt(latestMeaningful)) {
    return {
      shouldSend: false,
      reason: `latest meaningful preserved-session activity is ${latestMeaningful.type}, so the session appears to be awaiting operator input`,
    };
  }
  return {
    shouldSend: true,
    reason: `latest meaningful preserved-session activity is ${latestMeaningful.type}, so continuation input is still needed`,
  };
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
  const kanbanPath = taskFilePath(task, "kanban.json");
  const tracePath = taskFilePath(task, "trace.md");
  if (existingKanbanContent === null) {
    await createWorkspaceFile(task.path, "kanban.json", kanbanContent);
  } else {
    await writeWorkspaceFile(kanbanPath, kanbanContent);
  }
  await writeWorkspaceFile(tracePath, traceContent);
  if (verifyFinalization) {
    assertKanbanFinalizationState(await readWorkspaceFile(kanbanPath));
  }
}

async function verifyAutomaticStart(task: TaskSummary, origin: TaskStartClaim | string) {
  const ready =
    typeof origin === "string"
      ? await taskSuccessorOperation(origin, "verify")
      : await taskStartOperation(origin, "verify");
  if (ready.status !== "claimed" || ready.taskPath !== task.path)
    throw new Error(ready.message ?? "Requested task no longer authorized or ready.");
}

export const startKanbanSchedulerDispatcher = createAsyncThunk<
  void,
  {
    task: TaskSummary;
    hitlGates?: Partial<KanbanStartHitlGates> | null;
    sessionOverrides?: KanbanStartSessionOverrides | null;
    navigation?: KanbanStartNavigationOptions;
    guidedReady?: { rpcSessionId: string; eventId: string };
    successorRequestId?: string;
    taskStartClaim?: TaskStartClaim;
  }
>(
  "kanban/startSchedulerDispatcher",
  async (
    {
      task,
      hitlGates,
      sessionOverrides,
      navigation,
      guidedReady,
      successorRequestId,
      taskStartClaim,
    },
    { dispatch, getState, rejectWithValue },
  ) => {
    let claimToken: string | undefined;
    let launchAttempted = false;
    try {
      claimToken = await kanbanStartClaim(task.path);
      // Transactional eligibility cannot use the coalesced UI refresh result: a
      // competing file-watch refresh deliberately returns null for superseded scans.
      const workspace = await scanCurrentWorkspace();
      const fresh = workspace?.epics
        .flatMap((epic) => epic.tasks)
        .find((candidate) => candidate.path === task.path);
      if (!fresh) throw new Error("Task no longer exists in the selected workspace.");
      task = fresh;
      const eligibility = deriveSingleCardDispatcherEligibility(task);
      if (!eligibility.eligible) {
        throw new Error(eligibility.reasons.join(" "));
      }

      if (guidedReady) {
        const ready = await taskReadyOperation(
          guidedReady.rpcSessionId,
          guidedReady.eventId,
          "verify",
        );
        if (ready.status !== "claimed")
          throw new Error(ready.message ?? "Readiness changed before launch.");
      }
      const automaticOrigin = taskStartClaim ?? successorRequestId;
      if (automaticOrigin) {
        await verifyAutomaticStart(task, automaticOrigin);
        hitlGates = task.kanban?.hitlGates ?? hitlGates;
        sessionOverrides = undefined;
        navigation = { stayInKanban: true };
      }
      const kanbanPath = taskFilePath(task, "kanban.json");
      const tracePath = taskFilePath(task, "trace.md");
      const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      const existingTraceContent = await readWorkspaceFile(tracePath);
      const timestamp = formatTimestamp();
      const runId = `${createSchedulerRunId()}-${task.id}-${crypto.randomUUID().slice(0, 8)}`;
      const attempt = (task.kanban?.scheduler?.attempt ?? 0) + 1;
      const controller = "gui-kanban-one-click";
      const selectedHitlGates = normalizeKanbanStartHitlGates(hitlGates);
      const rpcSessionId = `kanban-task-${runId}`;
      const deterministicSessionPath = await piRpcBuildKanbanSessionPath(task.path, runId, attempt);

      const starting = buildKanbanSchedulerFiles({
        task,
        existingKanbanContent,
        existingTraceContent,
        timestamp,
        request: {
          runState: "preflight",
          piSession: rpcSessionId,
          piSessionPath: deterministicSessionPath,
          runId,
          attempt,
          controller,
          taskPath: task.path,
          nextAction: "One-click task run is starting an AI session.",
          resumePrompt: await buildWorkspaceKanbanPreflightResumePrompt({ taskId: task.id, runId }),
          evidence: `One-click task run preflight passed for ${task.id}.`,
          traceSummary: `One-click Kanban task run ${runId} passed preflight and is starting a Pi RPC session.`,
          executionModel:
            "Pending AI session start; execution model will be resolved before the initial prompt.",
          hitlGates: selectedHitlGates,
        },
      });

      await writeKanbanAndTrace({
        task,
        existingKanbanContent,
        kanbanContent: starting.kanbanContent,
        traceContent: starting.traceContent,
      });
      await dispatch(refreshWorkspaceSummary()).unwrap();

      const sessionName = kanbanPiSessionName(task, runId);
      const sessionLabel = sessionName;
      const prompt = await renderWorkspaceSingleCardDispatcherPrompt({
        task,
        metadata: task.kanban ?? null,
        runId,
        hitlGates: selectedHitlGates,
      });
      if (successorRequestId) {
        const ready = await taskSuccessorOperation(successorRequestId, "begin");
        if (ready.status !== "claimed" || ready.taskPath !== task.path)
          throw new Error(ready.message ?? "Successor authority revoked before RPC startup.");
      }
      dispatch(sessionConnecting(rpcSessionId));
      launchAttempted = true;
      const cockpitSessionId = await piRpcStartSession(rpcSessionId, undefined, {
        sessionPath: deterministicSessionPath,
        sessionContext: buildTaskPiRpcShellContext(task),
        ...(successorRequestId ? { successorRequestId } : {}),
        ...(taskStartClaim ? { taskStartClaim } : {}),
      });
      // Preserve the numeric session link before any prompt can be accepted. If a later
      // RPC result is uncertain, normal Resume must still recognize a live worker.
      const linkedStartup = JSON.parse(starting.kanbanContent) as KanbanMetadata;
      if (!linkedStartup.scheduler) throw new Error("Startup scheduler record is missing.");
      linkedStartup.scheduler.piSession = `${rpcSessionId} cockpit:${cockpitSessionId}`;
      await writeWorkspaceFile(kanbanPath, `${JSON.stringify(linkedStartup, null, 2)}\n`);
      await dispatch(refreshWorkspaceSummary()).unwrap();
      await piRpcSendRawAndWaitForResponse(
        rpcSessionId,
        JSON.stringify({ type: "set_session_name", name: sessionName }),
        ["set_session_name"],
      );
      const overrideWarnings: string[] = [];
      let executionModel: string;
      if (sessionOverrides?.model) {
        const overrideLabel = formatPiModelLabel(sessionOverrides.model);
        try {
          await piRpcSendRawAndWaitForResponse(
            rpcSessionId,
            JSON.stringify({
              type: "set_model",
              provider: sessionOverrides.model.provider,
              modelId: sessionOverrides.model.id,
            }),
            ["set_model"],
          );
          executionModel = `${overrideLabel} (explicit Start override)`;
        } catch (error) {
          const warning = `Model override could not be applied for ${overrideLabel} (${formatError(
            error,
            "apply model override",
          )}).`;
          overrideWarnings.push(warning);
          executionModel = await resolveCurrentPiExecutionModel(
            rpcSessionId,
            `${warning} using Pi default`,
          );
        }
      } else {
        const defaultModel = (getState() as RootState).uiPrefs.defaultPiModel;
        const defaultModelResult = await applyDefaultPiModelPreference({
          sessionId: rpcSessionId,
          defaultModel,
        });
        if (defaultModelResult.warning) overrideWarnings.push(defaultModelResult.warning);
        if (defaultModelResult.applied && defaultModelResult.modelLabel) {
          executionModel = `${defaultModelResult.modelLabel} (App Settings default)`;
        } else {
          const fallbackReason = defaultModelResult.warning
            ? defaultModelResult.warning
            : "no explicit or App Settings default model was applied";
          executionModel = await resolveCurrentPiExecutionModel(rpcSessionId, fallbackReason);
        }
      }
      if (sessionOverrides?.thinkingLevel) {
        try {
          const thinkingResult = await applyPiThinkingLevelForActiveModel({
            sessionId: rpcSessionId,
            requestedLevel: sessionOverrides.thinkingLevel,
            requestLabel: "Pi thinking override",
            modelLabel: sessionOverrides.model
              ? formatPiModelLabel(sessionOverrides.model)
              : executionModel,
          });
          if (thinkingResult.warning) overrideWarnings.push(thinkingResult.warning);
        } catch (error) {
          overrideWarnings.push(
            `Thinking override could not be applied (${formatError(error, "apply thinking override")}).`,
          );
        }
      } else {
        const defaultThinkingResult = await applyDefaultPiThinkingLevelPreference({
          sessionId: rpcSessionId,
          defaultLevel: (getState() as RootState).uiPrefs.defaultPiThinkingLevel,
          modelLabel: executionModel,
        });
        if (defaultThinkingResult.warning) overrideWarnings.push(defaultThinkingResult.warning);
      }
      dispatch(sessionConnected(rpcSessionId));
      dispatch(
        piRpcSessionRegistered({
          cockpitSessionId,
          rpcSessionId,
          label: sessionLabel,
          context: kanbanPiSessionContext(task, runId),
        }),
      );
      if (!navigation?.stayInKanban) {
        dispatch(userLiveSessionChanged(cockpitSessionId));
        dispatch(sidebarViewChanged("pi-sessions"));
        dispatch(cockpitRailPanelSet("session"));
        dispatch(userCockpitShown());
        dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      }
      await dispatch(
        processTaskActivatedForLivePiRpcSession({
          sessionId: cockpitSessionId,
          taskPath: task.path,
        }),
      ).unwrap();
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
      dispatch(turnRunning(rpcSessionId));
      const implementationStartedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      await piRpcSendInput(rpcSessionId, prompt);

      const persistedSessionPath = deterministicSessionPath;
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
          piSession: `${rpcSessionId} cockpit:${cockpitSessionId}`,
          piSessionName: sessionName,
          piSessionPath: persistedSessionPath,
          implementationStartedAt,
          executionModel,
          lastOutcome:
            overrideWarnings.length > 0
              ? `Pi RPC session started; override warning: ${overrideWarnings.join(" ")}`
              : "Pi RPC session started",
          nextAction:
            "One AI session is active for this task. Watch the Sidebar AI Sessions tab and Cockpit Session tab for progress.",
          resumePrompt: await buildWorkspaceKanbanRunningResumePrompt({
            taskId: task.id,
            cockpitSessionId,
            rpcSessionId,
            runId,
          }),
          evidence:
            overrideWarnings.length > 0
              ? `Pi RPC cockpit session ${cockpitSessionId} started for one-click task run ${runId}; ${overrideWarnings.join(" ")}`
              : navigation?.stayInKanban
                ? `Pi RPC cockpit session ${cockpitSessionId} started for one-click task run ${runId}; the operator stayed in Kanban.`
                : `Pi RPC cockpit session ${cockpitSessionId} started for one-click task run ${runId} and was selected as the live cockpit session.`,
          traceSummary: `One-click Kanban task run ${runId} started Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId}.`,
          hitlGates: selectedHitlGates,
        },
      });

      await writeKanbanAndTrace({
        task,
        existingKanbanContent: latestKanbanContent,
        kanbanContent: running.kanbanContent,
        traceContent: running.traceContent,
      });
      assertKanbanImplementationStartPersisted(
        await readWorkspaceFile(kanbanPath),
        running.kanbanContent,
      );
      await dispatch(refreshWorkspaceSummary()).unwrap();
      await kanbanStartClaim(task.path, claimToken);
      claimToken = undefined;
      dispatch(workspaceErrorSet(overrideWarnings.length > 0 ? overrideWarnings.join(" ") : null));
    } catch (error) {
      const message = formatError(error, "start Kanban task run");
      if (guidedReady)
        await taskReadyOperation(
          guidedReady.rpcSessionId,
          guidedReady.eventId,
          "finish",
          launchAttempted ? "uncertain" : "skipped",
        ).catch(() => {});
      if (successorRequestId)
        await taskSuccessorOperation(
          successorRequestId,
          "finish",
          launchAttempted ? "uncertain" : "skipped",
        ).catch(() => {});
      dispatch(workspaceErrorSet(message));
      return rejectWithValue(message);
    } finally {
      // Once RPC startup was attempted, an error is uncertain: never auto-release/retry.
      if (claimToken && !launchAttempted) await kanbanStartClaim(task.path, claimToken);
    }
  },
);

export const persistKanbanSchedulerSessionCost = createAsyncThunk<
  void,
  { cockpitSessionId: number; rpcSessionId: string; cost: number }
>(
  "kanban/persistSchedulerSessionCost",
  async ({ cockpitSessionId, rpcSessionId, cost }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const context = state.harness.piRpcSessionContextByCockpitId?.[cockpitSessionId];
    if (!context?.taskPath || !context.runId) return;
    if (context.rpcSessionId !== rpcSessionId) return;

    const kanbanPath = `${context.taskPath}/kanban.json`;
    const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
    if (existingKanbanContent === null) return;

    const nextKanbanContent = updateKanbanSchedulerSessionCostContent({
      existingKanbanContent,
      cost,
      runId: context.runId,
      rpcSessionId,
    });
    if (nextKanbanContent === existingKanbanContent) return;

    // Cost observations must not overwrite a model's intervening link/packet edits.
    await writeWorkspaceFile(kanbanPath, nextKanbanContent, existingKanbanContent);
    await dispatch(refreshWorkspaceSummary()).unwrap();
    dispatch(workspaceErrorSet(null));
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

      const kanbanPath = taskFilePath(task, "kanban.json");
      const tracePath = taskFilePath(task, "trace.md");
      const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      const existingTraceContent = await readWorkspaceFile(tracePath);
      const timestamp = formatTimestamp();
      const runId = scheduler.runId;
      const attempt = scheduler.attempt ?? 1;
      const controller = scheduler.controller ?? "gui-kanban-one-click";
      const previousPiSession = scheduler.piSession;
      const sessionPath = await piRpcResolveSessionPath(scheduler.piSessionPath);
      if (!sessionPath) {
        throw new Error(
          `Could not locate preserved AI session file for run ${runId} on this machine.`,
        );
      }
      const rpcSessionId = `kanban-task-${runId}-resume-${attempt + 1}`;
      const interruptedResumePrompt = task.kanban?.scheduler?.runId
        ? await buildWorkspaceKanbanInterruptedResumePrompt({
            taskId: task.id,
            runId: task.kanban.scheduler.runId,
          })
        : undefined;
      const reconciliationRequest = buildMissingSessionReconciliationRequest({
        task,
        timestamp,
        resumePrompt: interruptedResumePrompt,
      });
      const resumeInput = "resume work";

      dispatch(sessionConnecting(rpcSessionId));
      const cockpitSessionId = await piRpcStartSession(rpcSessionId, undefined, {
        sessionContext: buildTaskPiRpcShellContext(task),
      });
      const history = await piRpcLoadSessionActivity(sessionPath);
      const autoPromptDecision = deriveKanbanResumeAutoPromptDecision(history.entries);
      dispatch(activityLoaded({ sessionId: rpcSessionId, entries: history.entries }));
      await piRpcSendRawAndWaitForResponse(
        rpcSessionId,
        JSON.stringify({ type: "resume_session", sessionPath }),
        ["resume_session", "switch_session"],
      );
      const stateResponse = await piRpcSendRawAndWaitForResponsePayload(
        rpcSessionId,
        JSON.stringify({ type: "get_state" }),
        ["get_state"],
      );
      assertSuccessfulPiNameResponse(stateResponse, "get_state");
      let sessionName = confirmedPiSessionName(stateResponse.data);
      if (!sessionName) {
        sessionName = `Pi ${cockpitSessionId}`;
        await piRpcSendRawAndWaitForResponse(
          rpcSessionId,
          JSON.stringify({ type: "set_session_name", name: sessionName }),
          ["set_session_name"],
        );
      }
      const sessionLabel = sessionName;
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
      dispatch(sidebarViewChanged("pi-sessions"));
      dispatch(cockpitRailPanelSet("session"));
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      await dispatch(
        processTaskActivatedForLivePiRpcSession({
          sessionId: cockpitSessionId,
          taskPath: task.path,
        }),
      ).unwrap();
      if (autoPromptDecision.shouldSend) {
        dispatch(userInputSent({ sessionId: rpcSessionId, text: resumeInput }));
        dispatch(turnRunning(rpcSessionId));
        await piRpcSendInput(rpcSessionId, resumeInput);
      }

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
          piSession: `${rpcSessionId} cockpit:${cockpitSessionId}`,
          piSessionName: sessionName,
          piSessionPath: sessionPath,
          continuationOf: previousPiSession,
          executionModel: scheduler.executionModel,
          stopReason: reconciliationRequest?.lastOutcome ?? scheduler.stopReason,
          lastOutcome: autoPromptDecision.shouldSend
            ? `Resumed preserved AI session file ${sessionPath} for run ${runId} in clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} and sent \`${resumeInput}\`.`
            : `Resumed preserved AI session file ${sessionPath} for run ${runId} in clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} without auto-sending \`${resumeInput}\` because ${autoPromptDecision.reason}.`,
          nextAction: autoPromptDecision.shouldSend
            ? "Preserved AI session is resumed in a clean GUI Pi shell; continue from canonical task files after the short `resume work` input."
            : "Preserved AI session is resumed in the Cockpit Session tab and appears to be awaiting operator input; review the resumed session and provide the next operator input if needed.",
          resumePrompt: await buildWorkspaceKanbanCleanSessionResumePrompt({
            taskId: task.id,
            rpcSessionId,
            sessionPath,
            autoPromptSent: autoPromptDecision.shouldSend,
          }),
          evidence: autoPromptDecision.shouldSend
            ? `Clean GUI Pi RPC cockpit session ${cockpitSessionId} resumed preserved AI session file ${sessionPath} and sent \`${resumeInput}\` via Pi RPC input; previous GUI link ${previousPiSession}. Prompt gate: ${autoPromptDecision.reason}.`
            : `Clean GUI Pi RPC cockpit session ${cockpitSessionId} resumed preserved AI session file ${sessionPath} and suppressed \`${resumeInput}\`; previous GUI link ${previousPiSession}. Prompt gate: ${autoPromptDecision.reason}.`,
          traceSummary: autoPromptDecision.shouldSend
            ? `Resumed preserved AI session for Kanban run ${runId}: clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} switched to ${sessionPath} and sent \`${resumeInput}\`.`
            : `Resumed preserved AI session for Kanban run ${runId}: clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} switched to ${sessionPath} and suppressed \`${resumeInput}\` because ${autoPromptDecision.reason}.`,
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
