import { formatTaskPiSessionLabel } from "../domain/sessionLabel";
import { errorReason } from "../domain/startFailure";
import { evaluateDispatcherEligibility as deriveSingleCardDispatcherEligibility } from "../domain/index";
import type { KanbanMetadata } from "../../../shared/kanban";
import {
  RESUME_CONTINUE_INPUT,
  deriveResumeContinueDecision,
} from "../../../shared/piResumeContinue";
import { PiRpcPreSpawnRejection } from "../../../shared/piRpcStartup";
import {
  taskStarterLabel,
  type KanbanTask as TaskSummary,
  type TaskStartClaim,
  type TaskStarter,
} from "../domain/runContract";
import type { KanbanStartRequest, KanbanRunCapabilities } from "./runCapabilities";
import { applyResumeSelection, launchKanbanResume } from "./launchKanbanResume";
import { launchKanbanSideSession } from "./launchKanbanSideSession";
import {
  applyStartSettings,
  closeAfterModelRefusal,
  StartModelError,
  StartSelectionError,
} from "./startSettings";

export function createKanbanRunWorkflows(ports: KanbanRunCapabilities) {
  const { files, admission, sessions, codecs, facts, clock, formatError } = ports;
  const {
    read: readWorkspaceFile,
    write: writeWorkspaceFile,
    create: createWorkspaceFile,
    scan: scanCurrentWorkspace,
  } = files;
  const {
    claim: kanbanStartClaim,
    successor: taskSuccessorOperation,
    start: taskStartOperation,
  } = admission;
  const {
    buildPath: piRpcBuildKanbanSessionPath,
    resolvePath: piRpcResolveSessionPath,
    loadActivity: piRpcLoadSessionActivity,
    input: piRpcSendInput,
    start: piRpcStartSession,
  } = sessions;
  const {
    assertStarted: assertKanbanImplementationStartPersisted,
    assertFinalized: assertKanbanFinalizationState,
    buildFiles: buildKanbanSchedulerFiles,
    reconciliation: buildMissingSessionReconciliationRequest,
    normalizeGates: normalizeKanbanStartHitlGates,
    dispatcherPrompt: renderWorkspaceSingleCardDispatcherPrompt,
    shellContext: buildTaskPiRpcShellContext,
    parseMetadata: parseKanbanJsonContent,
  } = codecs;
  const {
    cleanResume: buildWorkspaceKanbanCleanSessionResumePrompt,
    interruptedResume: buildWorkspaceKanbanInterruptedResumePrompt,
    preflightResume: buildWorkspaceKanbanPreflightResumePrompt,
    runningResume: buildWorkspaceKanbanRunningResumePrompt,
  } = codecs.prompts;
  function kanbanPiSessionName(task: TaskSummary, _runId: string) {
    return formatTaskPiSessionLabel(task);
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

  async function readOrCreateTrace(task: TaskSummary) {
    try {
      return await readWorkspaceFile(taskFilePath(task, "trace.md"));
    } catch (readError) {
      try {
        await createWorkspaceFile(task.path, "trace.md", "");
      } catch {
        throw readError;
      }
      return "";
    }
  }

  async function observedRuntimeVersion() {
    try {
      const version = (await ports.runtimeVersion())?.trim();
      return version && version.toLowerCase() !== "unknown" ? version : null;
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
    const kanbanPath = taskFilePath(task, "kanban.json");
    const tracePath = taskFilePath(task, "trace.md");
    if (existingKanbanContent === null) {
      throw new Error(
        "This action requires an existing, readable kanban.json with task classification.",
      );
    }
    await writeWorkspaceFile(kanbanPath, kanbanContent, existingKanbanContent);
    await writeWorkspaceFile(tracePath, traceContent);
    if (verifyFinalization) {
      assertKanbanFinalizationState(await readWorkspaceFile(kanbanPath));
    }
  }

  function assertExecutionControls(metadata: KanbanMetadata | null) {
    if (metadata?.scheduler?.stopRequested || metadata?.scheduler?.pauseRequested) {
      throw new Error(
        "Worker continuation paused by saved Stop/Pause controls; reports remain available. Explicitly clear the control before execution.",
      );
    }
  }

  async function currentRun(
    task: TaskSummary,
    runId: string,
    piSession: string,
    sessionPath: string | null,
    checkControls = true,
  ) {
    const content = await readWorkspaceFile(taskFilePath(task, "kanban.json"));
    const metadata = parseKanbanJsonContent(content);
    if (
      !metadata ||
      metadata.scheduler?.runId !== runId ||
      metadata.scheduler.piSession !== piSession ||
      metadata.scheduler.piSessionPath !== sessionPath
    ) {
      throw new Error(
        "Worker linkage changed; preserve the recorded session and reconcile ownership before continuation.",
      );
    }
    if (checkControls) assertExecutionControls(metadata);
    return { content, metadata };
  }

  async function promoteConfirmedStart(
    task: TaskSummary,
    runId: string,
    piSession: string,
    sessionPath: string,
    cockpitSessionId: number,
  ) {
    const path = taskFilePath(task, "checklist.md");
    const content = await readWorkspaceFile(path);
    const headings = [...content.matchAll(/^## Status: ([^\r\n]+)\r?$/gm)];
    if (
      headings.length !== 1 ||
      !["🟡 Not started", "🟡 In progress", "🔴 Blocked"].includes(headings[0][1])
    ) {
      throw new Error(
        "Confirmed Start lifecycle not persisted: checklist has a terminal or unsupported status; preserve current content and reconcile the session.",
      );
    }
    await currentRun(task, runId, piSession, sessionPath, false);
    if (headings[0][1] !== "🟡 In progress") {
      await writeWorkspaceFile(
        path,
        content.replace(
          /^## Status: (?:🟡 Not started|🔴 Blocked)(?=\r?$)/m,
          "## Status: 🟡 In progress",
        ),
        content,
      );
    }
    await Promise.all([facts.refreshWorkspace(), facts.refreshArtifacts(cockpitSessionId, [path])]);
  }

  async function verifyAutomaticStart(task: TaskSummary, origin: TaskStartClaim | string) {
    if (typeof origin === "string") {
      const ready = await taskSuccessorOperation(origin, "verify");
      if (ready.status !== "claimed" || ready.taskPath !== task.path)
        throw new Error(ready.message ?? "Requested task no longer authorized or ready.");
      return {};
    }
    const ready = await taskStartOperation(origin, "verify");
    if (ready.status !== "claimed" || ready.taskPath !== task.path)
      throw new Error(ready.message ?? "Requested task no longer authorized or ready.");
    return { selection: ready.selection, startedBy: ready.coordinator };
  }

  async function recordFailedStartup(input: {
    task: TaskSummary;
    rpcSessionId: string;
    sessionPath: string;
    runId: string;
    attempt: number;
    controller: string;
    hitlGates: NonNullable<KanbanMetadata["hitlGates"]>;
    piSession?: string;
    reason: string;
    nextAction: string;
  }) {
    const {
      task,
      rpcSessionId,
      sessionPath,
      runId,
      attempt,
      controller,
      hitlGates,
      piSession = rpcSessionId,
      reason,
      nextAction,
    } = input;
    const kanbanPath = taskFilePath(task, "kanban.json");
    const tracePath = taskFilePath(task, "trace.md");
    const latestKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
    const latest = parseKanbanJsonContent(latestKanbanContent);
    if (
      latest?.scheduler?.runId !== runId ||
      latest.scheduler.piSession !== piSession ||
      latest.scheduler.runState !== "preflight"
    )
      throw new Error("Startup linkage changed before the failure could be recorded.");
    const failed = buildKanbanSchedulerFiles({
      task,
      existingKanbanContent: latestKanbanContent,
      existingTraceContent: await readWorkspaceFile(tracePath),
      timestamp: clock.timestamp(),
      request: {
        runState: "failed",
        runId,
        attempt,
        controller,
        taskPath: task.path,
        piSession,
        piSessionPath: sessionPath,
        hitlGates,
        lastOutcome: reason,
        nextAction,
        resumePrompt: nextAction,
        evidence: `Startup for ${rpcSessionId}: ${reason}`,
        traceSummary: `Startup for ${runId}: ${reason}`,
      },
    });
    await writeKanbanAndTrace({
      task,
      existingKanbanContent: latestKanbanContent,
      kanbanContent: failed.kanbanContent,
      traceContent: failed.traceContent,
    });
    await facts.refreshWorkspace();
  }

  async function start({
    task,
    hitlGates,
    sessionOverrides,
    navigation,
    successorRequestId,
    taskStartClaim,
    repairStartKey,
  }: KanbanStartRequest) {
    let claimToken: string | undefined;
    let launchAttempted = false;
    try {
      claimToken = await kanbanStartClaim(task.path);
      const workspace = await scanCurrentWorkspace([task.path]);
      const fresh = workspace?.epics
        .flatMap((epic) => epic.tasks)
        .find((candidate) => candidate.path === task.path);
      if (!fresh) throw new Error("Task no longer exists in the selected workspace.");
      task = fresh;
      const eligibility = deriveSingleCardDispatcherEligibility(task, Boolean(successorRequestId));
      if (!eligibility.eligible) {
        throw new Error(eligibility.reasons.join(" "));
      }

      const automaticOrigin = taskStartClaim ?? successorRequestId;
      let strictThinking = false;
      let startedBy: TaskStarter | undefined;
      if (automaticOrigin) {
        ({ selection: sessionOverrides, startedBy } = await verifyAutomaticStart(
          task,
          automaticOrigin,
        ));
        strictThinking = Boolean(taskStartClaim && sessionOverrides);
        hitlGates = task.kanban?.hitlGates ?? hitlGates;
        navigation = { stayInKanban: true };
      }
      const kanbanPath = taskFilePath(task, "kanban.json");
      const tracePath = taskFilePath(task, "trace.md");
      const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      const existingTraceContent = await readOrCreateTrace(task);
      const timestamp = clock.timestamp();
      const runId = `${clock.runId()}-${task.id}-${clock.uniqueSuffix()}`;
      const attempt = (task.kanban?.scheduler?.attempt ?? 0) + 1;
      const controller = "gui-kanban-one-click";
      const selectedHitlGates = normalizeKanbanStartHitlGates(hitlGates ?? task.kanban?.hitlGates);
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
      await facts.refreshWorkspace();

      const sessionName = kanbanPiSessionName(task, runId);
      const sessionLabel = sessionName;
      let prompt = await renderWorkspaceSingleCardDispatcherPrompt({
        task,
        metadata: task.kanban ?? null,
        runId,
        hitlGates: selectedHitlGates,
        startedBy,
      });
      if (successorRequestId) {
        const ready = await taskSuccessorOperation(successorRequestId, "begin");
        if (ready.status !== "claimed" || ready.taskPath !== task.path)
          throw new Error(ready.message ?? "Successor authority revoked before RPC startup.");
      }
      await currentRun(task, runId, rpcSessionId, deterministicSessionPath);
      facts.connecting(rpcSessionId);
      launchAttempted = true;
      let cockpitSessionId: number;
      try {
        cockpitSessionId = await piRpcStartSession(rpcSessionId, undefined, {
          sessionPath: deterministicSessionPath,
          sessionContext: buildTaskPiRpcShellContext(task),
          displayType: "task",
          freshConversation: true,
          taskGuidanceRole: "task-worker",
          ...(sessionOverrides?.model ? { holdForModel: true } : {}),
          ...(successorRequestId ? { successorRequestId } : {}),
          ...(taskStartClaim ? { taskStartClaim } : {}),
          repairStartKey,
        });
      } catch (error) {
        if (!(error instanceof PiRpcPreSpawnRejection) || error.sessionId !== rpcSessionId) {
          throw error;
        }
        launchAttempted = false;
        await recordFailedStartup({
          task,
          rpcSessionId,
          sessionPath: deterministicSessionPath,
          runId,
          attempt,
          controller,
          hitlGates: selectedHitlGates,
          reason: `Startup rejected before spawn: ${error.message}`,
          nextAction:
            "Resolve the startup error, then use normal Start. No worker was spawned; no automatic retry.",
        }).catch((failure: unknown) => {
          throw new Error(`${error.message} ${formatError(failure, "record startup refusal")}`);
        });
        throw error;
      }
      const currentStartup = await currentRun(task, runId, rpcSessionId, deterministicSessionPath);
      const linkedStartup = currentStartup.metadata;
      if (!linkedStartup.scheduler) throw new Error("Startup scheduler record is missing.");
      linkedStartup.scheduler.piSession = `${rpcSessionId} cockpit:${cockpitSessionId}`;
      await writeWorkspaceFile(
        kanbanPath,
        `${JSON.stringify(linkedStartup, null, 2)}\n`,
        currentStartup.content,
      );
      await facts.refreshWorkspace();
      await sessions.setSessionName(rpcSessionId, sessionName);
      const { executionModel, overrideWarnings } = await applyStartSettings(
        ports,
        rpcSessionId,
        sessionOverrides,
        strictThinking,
      ).catch(async (error: unknown) => {
        if (!(error instanceof StartModelError)) throw error;
        const stopped = await closeAfterModelRefusal(ports, rpcSessionId, error);
        await recordFailedStartup({
          task,
          rpcSessionId,
          sessionPath: deterministicSessionPath,
          runId,
          attempt,
          controller,
          hitlGates: selectedHitlGates,
          piSession: `${rpcSessionId} cockpit:${cockpitSessionId}`,
          reason: error.message,
          nextAction: stopped
            ? "Resolve the model error, then use normal Start. No task input was sent."
            : "Inspect the retained session before starting again; closure was not confirmed.",
        }).catch(() => {
          error.message += " Could not record the failed startup on the task card.";
        });
        if (stopped && claimToken) {
          try {
            await kanbanStartClaim(task.path, claimToken);
            claimToken = undefined;
          } catch {
            error.message += " Could not release the Start claim.";
          }
        }
        if (taskStartClaim)
          await taskStartOperation(taskStartClaim, "finish", "uncertain").catch(() => undefined);
        throw error;
      });
      const landed = facts.registerSession({
        rpcSessionId,
        cockpitSessionId,
        label: sessionLabel,
        task,
        runId,
      });
      await facts.activateTask(cockpitSessionId, task.path);
      const beforeInput = await currentRun(
        task,
        runId,
        `${rpcSessionId} cockpit:${cockpitSessionId}`,
        deterministicSessionPath,
      );
      prompt = await renderWorkspaceSingleCardDispatcherPrompt({
        task,
        metadata: beforeInput.metadata,
        runId,
        hitlGates: normalizeKanbanStartHitlGates(beforeInput.metadata.hitlGates),
        startedBy,
      });
      await currentRun(
        task,
        runId,
        `${rpcSessionId} cockpit:${cockpitSessionId}`,
        deterministicSessionPath,
      );
      facts.initialPrompt({
        sessionId: rpcSessionId,
        text: prompt,
        source: "kanban-dispatcher",
        runId,
        taskPath: task.path,
        cockpitSessionId,
      });
      facts.running(rpcSessionId);
      const implementationStartedAt = clock.implementationStartedAt();
      await sessions.startInput(rpcSessionId, prompt);
      await promoteConfirmedStart(
        task,
        runId,
        `${rpcSessionId} cockpit:${cockpitSessionId}`,
        deterministicSessionPath,
        cockpitSessionId,
      );

      const firstImplementationPivanVersion = await observedRuntimeVersion();
      const persistedSessionPath = deterministicSessionPath;
      const { content: latestKanbanContent } = await currentRun(
        task,
        runId,
        `${rpcSessionId} cockpit:${cockpitSessionId}`,
        deterministicSessionPath,
      );
      const latestTraceContent = await readWorkspaceFile(tracePath);
      const running = buildKanbanSchedulerFiles({
        task,
        existingKanbanContent: latestKanbanContent,
        existingTraceContent: latestTraceContent,
        timestamp: clock.timestamp(),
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
          firstImplementationPivanVersion,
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
                : landed
                  ? `Pi RPC cockpit session ${cockpitSessionId} started for one-click task run ${runId} and was selected as the live cockpit session.`
                  : `Pi RPC cockpit session ${cockpitSessionId} started for one-click task run ${runId} without changing the active view.`,
          traceSummary: `One-click Kanban task run ${runId} started Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId}.${startedBy ? ` Started by ${taskStarterLabel(startedBy)}.` : ""}`,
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
      await facts.refreshWorkspace();
      await kanbanStartClaim(task.path, claimToken);
      claimToken = undefined;
      facts.error(overrideWarnings.length > 0 ? overrideWarnings.join(" ") : null);
    } catch (error) {
      const selectionFailure = error instanceof StartSelectionError ? error.message : undefined;
      let message =
        selectionFailure ??
        (taskStartClaim || successorRequestId
          ? errorReason(error)
          : formatError(error, "start Kanban task run"));
      if (selectionFailure && !(error instanceof StartModelError)) {
        try {
          const tracePath = taskFilePath(task, "trace.md");
          const trace = await readWorkspaceFile(tracePath);
          await writeWorkspaceFile(
            tracePath,
            `${trace.trimEnd()}\n\n### ${clock.timestamp()} — Task start selection\n\n- ${selectionFailure}\n`,
            trace,
          );
          await facts.refreshWorkspace();
        } catch {
          message +=
            " The no-input failure could not be recorded in the task trace; inspect the preserved session and request.";
        }
      }
      const preserveOriginalLaunchError = () => undefined;
      if (taskStartClaim && !launchAttempted)
        await taskStartOperation(taskStartClaim, "finish", "skipped").catch(
          preserveOriginalLaunchError,
        );
      if (successorRequestId)
        await taskSuccessorOperation(
          successorRequestId,
          "finish",
          launchAttempted ? "uncertain" : "skipped",
        ).catch(preserveOriginalLaunchError);
      throw message;
    } finally {
      if (claimToken && !launchAttempted) await kanbanStartClaim(task.path, claimToken);
    }
  }
  async function resume({
    task,
    sendContinue = true,
    taskStartClaim,
  }: {
    task: TaskSummary;
    sendContinue?: boolean;
    taskStartClaim?: TaskStartClaim;
  }) {
    try {
      const kanbanPath = taskFilePath(task, "kanban.json");
      const tracePath = taskFilePath(task, "trace.md");
      const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      await readOrCreateTrace(task);
      const timestamp = clock.timestamp();
      const saved = parseKanbanJsonContent(existingKanbanContent);
      if (!saved) {
        throw new Error(
          "Resume refused: unsupported or missing Kanban record; preserve it and use its compatible runtime.",
        );
      }
      const scheduler = saved.scheduler;
      if (!scheduler?.runId || !scheduler.piSession) {
        throw new Error("Task has no recorded Kanban scheduler session to resume.");
      }
      assertExecutionControls(saved);
      task = { ...task, kanban: saved };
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
      const resumeInput = RESUME_CONTINUE_INPUT;

      await currentRun(task, runId, previousPiSession, scheduler.piSessionPath);
      const history = await piRpcLoadSessionActivity(sessionPath);
      const { selection, startedBy } = taskStartClaim
        ? await verifyAutomaticStart(task, taskStartClaim)
        : {};
      const resumedBy = startedBy ? ` Resumed by ${taskStarterLabel(startedBy)}.` : "";
      await currentRun(task, runId, previousPiSession, scheduler.piSessionPath);
      facts.connecting(rpcSessionId);
      const cockpitSessionId = await launchKanbanResume(
        ports,
        task,
        rpcSessionId,
        sessionPath,
        taskStartClaim,
        Boolean(selection?.model),
      );
      await ports.preferences.restoreResume({
        sessionId: rpcSessionId,
        savedSettings: history.savedSettings,
        defaultModel: ports.preferences.defaultModel(),
        defaultThinking: ports.preferences.defaultThinking(),
      });
      const selectedModel =
        selection && (await applyResumeSelection(ports, rpcSessionId, selection));
      const autoPromptDecision = sendContinue
        ? deriveResumeContinueDecision(history.entries)
        : { shouldSend: false, reason: "the session was idle when it was last open" };
      let sessionName = await sessions.readSessionName(rpcSessionId);
      if (!sessionName) {
        sessionName = `Pi ${cockpitSessionId}`;
        await sessions.setSessionName(rpcSessionId, sessionName);
      }
      const sessionLabel = sessionName;
      facts.registerSession({ rpcSessionId, cockpitSessionId, label: sessionLabel, task, runId });
      facts.history({
        ...history,
        rpcSessionId,
        cockpitSessionId,
        sessionPath,
      });
      await facts.activateTask(cockpitSessionId, task.path);
      await currentRun(task, runId, previousPiSession, scheduler.piSessionPath);
      if (autoPromptDecision.shouldSend) {
        facts.userInput(rpcSessionId, resumeInput);
        facts.running(rpcSessionId);
        await piRpcSendInput(rpcSessionId, resumeInput);
      }

      const firstImplementationPivanVersion = await observedRuntimeVersion();
      const latest = await currentRun(task, runId, previousPiSession, scheduler.piSessionPath);
      const built = buildKanbanSchedulerFiles({
        task,
        existingKanbanContent: latest.content,
        existingTraceContent: await readWorkspaceFile(tracePath),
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
          firstImplementationPivanVersion,
          executionModel: selectedModel ?? scheduler.executionModel,
          stopReason: reconciliationRequest?.lastOutcome ?? scheduler.stopReason,
          lastOutcome: autoPromptDecision.shouldSend
            ? `Resumed preserved AI session file ${sessionPath} for run ${runId} in clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} and sent \`${resumeInput}\`.`
            : `Resumed preserved AI session file ${sessionPath} for run ${runId} in clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} without auto-sending \`${resumeInput}\` because ${autoPromptDecision.reason}.`,
          nextAction: autoPromptDecision.shouldSend
            ? `Preserved AI session is resumed in a clean GUI Pi shell; continue from canonical task files after the short \`${resumeInput}\` input.`
            : sendContinue
              ? "Preserved AI session is resumed in the Cockpit Session tab and appears to be awaiting operator input; review the resumed session and provide the next operator input if needed."
              : "Preserved AI session is reopened in the Cockpit Session tab without new input; review it and continue from canonical task files when ready.",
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
            ? `Resumed preserved AI session for Kanban run ${runId}: clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} switched to ${sessionPath} and sent \`${resumeInput}\`.${resumedBy}`
            : `Resumed preserved AI session for Kanban run ${runId}: clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} switched to ${sessionPath} and suppressed \`${resumeInput}\` because ${autoPromptDecision.reason}.${resumedBy}`,
        },
      });

      await writeKanbanAndTrace({
        task,
        existingKanbanContent: latest.content,
        kanbanContent: built.kanbanContent,
        traceContent: built.traceContent,
      });
      await facts.refreshWorkspace();
      facts.error(null);
    } catch (error) {
      throw taskStartClaim ? errorReason(error) : formatError(error, "resume Kanban task run");
    }
  }
  return {
    start,
    resume,
    sideSession: (input: Parameters<typeof launchKanbanSideSession>[1]) =>
      launchKanbanSideSession(ports, input),
  };
}
