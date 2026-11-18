import { formatTaskPiSessionLabel } from "../domain/sessionLabel";
import { evaluateDispatcherEligibility as deriveSingleCardDispatcherEligibility } from "../domain/index";
import type { KanbanMetadata } from "../../../shared/kanban";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { PiRpcPreSpawnRejection } from "../../../shared/piRpcStartup";
import type { KanbanTask as TaskSummary, TaskStartClaim } from "../domain/runContract";
import type { KanbanStartRequest, KanbanRunCapabilities } from "./runCapabilities";

/** Start/Resume sequencing; uncertain native attempts never release or auto-retry. */
export function createKanbanRunWorkflows(ports: KanbanRunCapabilities) {
  const { files, admission, sessions, preferences, codecs, facts, clock, formatError } = ports;
  const {
    read: readWorkspaceFile,
    write: writeWorkspaceFile,
    create: createWorkspaceFile,
    scan: scanCurrentWorkspace,
  } = files;
  const {
    claim: kanbanStartClaim,
    ready: taskReadyOperation,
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
    applyModel: applyDefaultPiModelPreference,
    modelLabel: formatPiModelLabel,
    applyDefaultThinking: applyDefaultPiThinkingLevelPreference,
    applyThinking: applyPiThinkingLevelForActiveModel,
  } = preferences;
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
      // Missing trace is repairable bookkeeping, not packet admission. Exclusive
      // native creation refuses unreadable/nonregular/concurrently added files.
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
      // Optional provenance cannot invent a version or change launch authority.
      return null;
    }
  }

  async function resolveCurrentPiExecutionModel(sessionId: string, fallbackReason: string) {
    try {
      const model = await sessions.readCurrentModel(sessionId);
      if (model) return `${formatPiModelLabel(model)} (Pi current model)`;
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
      await writeWorkspaceFile(kanbanPath, kanbanContent, existingKanbanContent);
    }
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
    // Confirmation already happened: a later Stop/Pause cannot make it un-happen.
    // Still reject a replaced run/session, and let canonical expected-content IO
    // refuse concurrent checklist changes. Never retry or overwrite a newer terminal.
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
    // Both fact paths run even if one fails. Neither has navigation authority;
    // artifact publication rejects remapped/unregistered originating sessions.
    await Promise.all([facts.refreshWorkspace(), facts.refreshArtifacts(cockpitSessionId, [path])]);
  }

  async function verifyAutomaticStart(task: TaskSummary, origin: TaskStartClaim | string) {
    if (typeof origin === "string") {
      const ready = await taskSuccessorOperation(origin, "verify");
      if (ready.status !== "claimed" || ready.taskPath !== task.path)
        throw new Error(ready.message ?? "Requested task no longer authorized or ready.");
      return undefined;
    }
    const ready = await taskStartOperation(origin, "verify");
    if (ready.status !== "claimed" || ready.taskPath !== task.path)
      throw new Error(ready.message ?? "Requested task no longer authorized or ready.");
    return ready.selection;
  }

  async function recordPreSpawnRejection(input: {
    task: TaskSummary;
    rpcSessionId: string;
    sessionPath: string;
    runId: string;
    attempt: number;
    controller: string;
    hitlGates: NonNullable<KanbanMetadata["hitlGates"]>;
    error: PiRpcPreSpawnRejection;
  }) {
    const { task, rpcSessionId, sessionPath, runId, attempt, controller, hitlGates, error } = input;
    const kanbanPath = taskFilePath(task, "kanban.json");
    const tracePath = taskFilePath(task, "trace.md");
    const latestKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
    const latest = parseKanbanJsonContent(latestKanbanContent);
    if (
      latest?.scheduler?.runId !== runId ||
      latest.scheduler.piSession !== rpcSessionId ||
      latest.scheduler.runState !== "preflight"
    )
      return;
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
        piSession: rpcSessionId,
        piSessionPath: sessionPath,
        hitlGates,
        lastOutcome: `Startup rejected before spawn: ${error.message}`,
        nextAction:
          "Resolve the startup error, then use normal Start. No worker was spawned; no automatic retry.",
        resumePrompt: `Start ${task.id} after resolving the retained pre-spawn rejection.`,
        evidence: `Native pre-spawn rejection for ${rpcSessionId}: ${error.message}`,
        traceSummary: `Startup for ${runId} rejected before spawn; exclusive claim can be released by its owner.`,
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
    guidedReady,
    successorRequestId,
    taskStartClaim,
    repairStartKey,
  }: KanbanStartRequest) {
    let claimToken: string | undefined;
    let launchAttempted = false;
    let selectionFailure: string | undefined;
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
      const eligibility = deriveSingleCardDispatcherEligibility(
        task,
        Boolean(guidedReady || successorRequestId),
      );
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
        // Only the live native origin supplies guided preferences, rechecked under exclusion.
        sessionOverrides = ready.implementationOverrides;
      }
      const automaticOrigin = taskStartClaim ?? successorRequestId;
      let strictSelection = false;
      if (automaticOrigin) {
        sessionOverrides = await verifyAutomaticStart(task, automaticOrigin);
        strictSelection = Boolean(taskStartClaim && sessionOverrides);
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
          ...(successorRequestId ? { successorRequestId } : {}),
          ...(taskStartClaim ? { taskStartClaim } : {}),
          repairStartKey,
        });
      } catch (error) {
        if (!(error instanceof PiRpcPreSpawnRejection) || error.sessionId !== rpcSessionId) {
          throw error; // Unknown/post-commit errors keep the exclusive claim and exact Resume.
        }
        launchAttempted = false; // Native proof for this invocation only; never infer from prose.
        await recordPreSpawnRejection({
          task,
          rpcSessionId,
          sessionPath: deterministicSessionPath,
          runId,
          attempt,
          controller,
          hitlGates: selectedHitlGates,
          error,
        });
        throw error;
      }
      // Preserve the numeric session link before any prompt can be accepted. If a later
      // RPC result is uncertain, normal Resume must still recognize a live worker.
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
      async function applyStartSettings() {
        const overrideWarnings: string[] = [];
        let executionModel: string;
        if (sessionOverrides?.model) {
          const overrideLabel = formatPiModelLabel(sessionOverrides.model);
          try {
            if (strictSelection)
              await sessions.setExplicitModel(rpcSessionId, sessionOverrides.model);
            else await sessions.setModel(rpcSessionId, sessionOverrides.model);
            executionModel = `${overrideLabel} (explicit Start override)`;
          } catch (error) {
            if (strictSelection) {
              selectionFailure = `Requested model ${overrideLabel} could not be confirmed; no task input was sent. Preserve the session for recovery.`;
              throw Object.assign(new Error(selectionFailure), { cause: error });
            }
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
          const defaultModel = preferences.defaultModel();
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
        if (sessionOverrides?.thinkingLevel && strictSelection) {
          try {
            await sessions.setExplicitThinking(rpcSessionId, sessionOverrides.thinkingLevel);
          } catch (error) {
            selectionFailure = `Requested thinking level ${sessionOverrides.thinkingLevel} could not be confirmed; no task input was sent. Preserve the session for recovery.`;
            throw Object.assign(new Error(selectionFailure), { cause: error });
          }
        } else if (sessionOverrides?.thinkingLevel) {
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
            defaultLevel: preferences.defaultThinking(),
            modelLabel: executionModel,
          });
          if (defaultThinkingResult.warning) overrideWarnings.push(defaultThinkingResult.warning);
        }
        return { executionModel, overrideWarnings };
      }
      const { executionModel, overrideWarnings } = await applyStartSettings();
      facts.registerSession({ rpcSessionId, cockpitSessionId, label: sessionLabel, task, runId });
      await facts.activateTask(cockpitSessionId, task.path);
      const beforeInput = await currentRun(
        task,
        runId,
        `${rpcSessionId} cockpit:${cockpitSessionId}`,
        deterministicSessionPath,
      );
      // Render current controls, not the preflight snapshot, after awaited startup.
      prompt = await renderWorkspaceSingleCardDispatcherPrompt({
        task,
        metadata: beforeInput.metadata,
        runId,
        hitlGates: normalizeKanbanStartHitlGates(beforeInput.metadata.hitlGates),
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
                : `Pi RPC cockpit session ${cockpitSessionId} started for one-click task run ${runId} and was selected as the live cockpit session.`,
          traceSummary: `One-click Kanban task run ${runId} started Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId}.`,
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
      let message = selectionFailure ?? formatError(error, "start Kanban task run");
      if (selectionFailure) {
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
      if (taskStartClaim && !launchAttempted)
        await taskStartOperation(taskStartClaim, "finish", "skipped").catch(() => {});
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
      facts.error(message);
      throw message;
    } finally {
      // Only a matching native pre-spawn rejection can undo launchAttempted.
      // Unknown/post-commit errors remain uncertain: never auto-release/retry.
      if (claimToken && !launchAttempted) await kanbanStartClaim(task.path, claimToken);
    }
  }
  async function resume({ task }: { task: TaskSummary }) {
    try {
      const kanbanPath = taskFilePath(task, "kanban.json");
      const tracePath = taskFilePath(task, "trace.md");
      const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
      await readOrCreateTrace(task);
      const timestamp = clock.timestamp();
      // A stale UI snapshot must not launch against an unsupported newer on-disk record.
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
      const resumeInput = "Continue from where you left off.";

      await currentRun(task, runId, previousPiSession, scheduler.piSessionPath);
      // Capture saved authority before Pi startup can append fallback settings.
      const history = await piRpcLoadSessionActivity(sessionPath);
      await currentRun(task, runId, previousPiSession, scheduler.piSessionPath);
      facts.connecting(rpcSessionId);
      const cockpitSessionId = await piRpcStartSession(rpcSessionId, undefined, {
        sessionPath,
        sessionContext: buildTaskPiRpcShellContext(task),
      });
      await ports.preferences.restoreResume({
        sessionId: rpcSessionId,
        savedSettings: history.savedSettings,
        defaultModel: ports.preferences.defaultModel(),
        defaultThinking: ports.preferences.defaultThinking(),
      });
      const autoPromptDecision = deriveKanbanResumeAutoPromptDecision(history.entries);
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
          // No gate override: the latest saved controls remain authoritative.
          executionModel: scheduler.executionModel,
          stopReason: reconciliationRequest?.lastOutcome ?? scheduler.stopReason,
          lastOutcome: autoPromptDecision.shouldSend
            ? `Resumed preserved AI session file ${sessionPath} for run ${runId} in clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} and sent \`${resumeInput}\`.`
            : `Resumed preserved AI session file ${sessionPath} for run ${runId} in clean GUI Pi RPC session ${rpcSessionId} / cockpit ${cockpitSessionId} without auto-sending \`${resumeInput}\` because ${autoPromptDecision.reason}.`,
          nextAction: autoPromptDecision.shouldSend
            ? `Preserved AI session is resumed in a clean GUI Pi shell; continue from canonical task files after the short \`${resumeInput}\` input.`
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
        existingKanbanContent: latest.content,
        kanbanContent: built.kanbanContent,
        traceContent: built.traceContent,
      });
      await facts.refreshWorkspace();
      facts.error(null);
    } catch (error) {
      const message = formatError(error, "resume Kanban task run");
      facts.error(message);
      throw message;
    }
  }
  return { start, resume };
}
