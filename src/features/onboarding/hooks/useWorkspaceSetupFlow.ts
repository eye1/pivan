import { useEffect, useMemo, useRef, useState } from "react";
import type {
  PiReadinessReport,
  PrerequisiteCheckReport,
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
  WorkspaceValidationResult,
} from "../../../shared/onboarding";
import type { WorkspaceSummary } from "../../../types";
import { setupNative } from "../adapters/setupNative";
import {
  createSetupWorkflow,
  type ReviewedPlan,
  type WorkspaceAction,
} from "../application/setupWorkflow";
import { evaluateWorkspaceActionGate } from "../domain/workspaceActionGate";
import { formatError } from "../../../lib/format";
import { captureStartupDiagnostics } from "../diagnostics";
import { evaluateStartupReadiness } from "../domain/startupReadiness";
import { cloneTargetForRemoteEdit, formatCommand } from "../domain/workspaceSetupHelpers";

export type SetupStep = "select" | "clone" | "create";

type UseWorkspaceSetupFlowOptions = {
  onWorkspaceReady: (summary: WorkspaceSummary) => void;
  onStartupReady?: () => void;
};

type SetupWorkflow = ReturnType<typeof createSetupWorkflow<WorkspaceSummary>>;

export function useWorkspaceSetupFlow({
  onWorkspaceReady,
  onStartupReady,
}: UseWorkspaceSetupFlowOptions) {
  const [setupState, setSetupState] = useState<WorkspaceSetupState | null>(null);
  const [step, setStep] = useState<SetupStep>("select");
  const [selectedPath, setSelectedPath] = useState("");
  const [cloneRemote, setCloneRemote] = useState("");
  const [cloneTarget, setCloneTarget] = useState("");
  const [cloneTargetTouched, setCloneTargetTouched] = useState(false);
  const [createTarget, setCreateTarget] = useState("");
  const [validation, setValidation] = useState<WorkspaceValidationResult | null>(null);
  const [cloneReview, setCloneReview] = useState<ReviewedPlan<WorkspaceClonePlan> | null>(null);
  const clonePlan = cloneReview?.plan ?? null;
  const [cloneValidation, setCloneValidation] = useState<WorkspaceValidationResult | null>(null);
  const [scaffoldReview, setScaffoldReview] = useState<ReviewedPlan<WorkspaceScaffoldPlan> | null>(
    null,
  );
  const scaffoldPlan = scaffoldReview?.plan ?? null;
  const workflow = useRef<SetupWorkflow | null>(null);
  const [prerequisiteReport, setPrerequisiteReport] = useState<PrerequisiteCheckReport | null>(
    null,
  );
  const [piReport, setPiReport] = useState<PiReadinessReport | null>(null);
  const [piBusy, setPiBusy] = useState(true);
  const [piError, setPiError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checksBusy, setChecksBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const clearCloneReview = () => {
    setCloneReview(null);
    setCloneValidation(null);
  };

  useEffect(() => {
    const session = createSetupWorkflow(setupNative, (outcome) => {
      switch (outcome.kind) {
        case "loaded": {
          const { state } = outcome;
          setSetupState(state);
          if (state.workspaceRoot) {
            setSelectedPath(state.workspaceRoot);
            setValidation(state.validation);
          }
          setCloneRemote(state.cloneRemote);
          setCloneTarget(state.recommendedPath);
          setCreateTarget(state.recommendedPath);
          setCloneReview(null);
          break;
        }
        case "selected":
          setSelectedPath(outcome.path);
          setValidation(null);
          break;
        case "validated":
          setValidation(outcome.validation);
          setMessage(outcome.message);
          break;
        case "cloneTargetPicked":
          setCloneTarget(outcome.path);
          setCloneTargetTouched(false);
          setCloneReview(null);
          setCloneValidation(null);
          break;
        case "scaffoldTargetPicked":
          setCreateTarget(outcome.path);
          setScaffoldReview(null);
          break;
        case "cloneReviewed":
          setCloneReview(outcome.review);
          setMessage(outcome.message);
          break;
        case "scaffoldReviewed":
          setScaffoldReview(outcome.review);
          if (outcome.message !== undefined) setMessage(outcome.message);
          break;
        case "incompatible":
          setCloneValidation(outcome.validation);
          setMessage(outcome.message);
          break;
        case "blocked":
        case "cancelled":
          setMessage(outcome.message);
          break;
        case "failed":
          setMessage(formatError(outcome.error, outcome.verb));
          break;
        case "prerequisites": {
          const { result } = outcome;
          setChecksBusy(result.kind === "started");
          if (result.kind === "checked") setPrerequisiteReport(result.report);
          if (result.kind === "failed") setMessage(formatError(result.error, result.verb));
          break;
        }
        case "piReadiness": {
          const { result } = outcome;
          setPiBusy(result.kind === "started");
          if (result.kind === "started") setPiError(null);
          if (result.kind === "checked") setPiReport(result.report);
          if (result.kind === "failed") setPiError(formatError(result.error, result.verb));
          break;
        }
      }
    });
    workflow.current = session;
    void session.load();
    return () => session.dispose();
  }, []);

  const displayedCommand = useMemo(() => {
    if (clonePlan) return formatCommand(clonePlan.command);
    if (setupState) return formatCommand(setupState.cloneCommand);
    return "Enter a Git SSH or HTTPS remote and review the exact clone command";
  }, [clonePlan, setupState]);

  const rememberedWorkspace = Boolean(
    setupState?.hasWorkspace && setupState.workspaceRoot && setupState.validation?.valid,
  );
  const activeWorkspaceForChecks = validation?.valid ? selectedPath : setupState?.workspaceRoot;
  const startupReadiness = useMemo(
    () =>
      evaluateStartupReadiness({
        setupState,
        prerequisiteReport,
        piReport,
        prerequisiteBusy: checksBusy,
        piBusy,
      }),
    [checksBusy, piBusy, piReport, prerequisiteReport, setupState],
  );
  const workspaceActionGate = useMemo(
    () => evaluateWorkspaceActionGate(prerequisiteReport, checksBusy),
    [checksBusy, prerequisiteReport],
  );
  const heroEyebrow = rememberedWorkspace ? "Workspace startup" : "First-run setup";
  const heroTitle = rememberedWorkspace
    ? "Opening your remembered Pivan workspace"
    : "Set up Pivan in a few safe steps";
  const heroDescription = rememberedWorkspace
    ? "Pivan found your saved workspace selection. Review startup readiness for that root without choosing or reconnecting the workspace again."
    : "Connect a compatible Pivan workspace repository, review local prerequisites, and confirm Pi is ready before starting an AI-backed Pivan session.";

  useEffect(() => {
    captureStartupDiagnostics(startupReadiness);
  }, [startupReadiness]);

  useEffect(() => {
    if (startupReadiness.ready && setupState?.hasWorkspace) {
      onStartupReady?.();
    }
  }, [onStartupReady, setupState?.hasWorkspace, startupReadiness.ready]);

  const run = (
    perform: (
      session: SetupWorkflow,
      action: WorkspaceAction<WorkspaceSummary>,
    ) => Promise<void> | undefined,
  ) => {
    const session = workflow.current;
    if (!session) return Promise.resolve();
    let started = false;
    const pending = perform(session, {
      gate: workspaceActionGate,
      onStart: () => {
        started = true;
        setBusy(true);
        setMessage(null);
      },
      onConnected: ({ summary, setupState }) => {
        setSetupState(setupState);
        setSelectedPath(summary.root);
        setValidation(setupState.validation);
        onWorkspaceReady(summary);
      },
    });
    return (pending ?? Promise.resolve()).finally(() => {
      if (started && session.isActive()) setBusy(false);
    });
  };

  const handleCloneRemoteChange = (remote: string) => {
    workflow.current?.invalidateClone();
    setCloneRemote(remote);
    clearCloneReview();
    const nextTarget = cloneTargetForRemoteEdit(
      remote,
      cloneTarget,
      setupState?.recommendedPath,
      cloneTargetTouched,
    );
    if (nextTarget !== null) setCloneTarget(nextTarget);
  };

  const handleCloneTargetChange = (targetPath: string) => {
    workflow.current?.invalidateClone();
    setCloneTarget(targetPath);
    setCloneTargetTouched(true);
    clearCloneReview();
  };

  return {
    hero: {
      eyebrow: heroEyebrow,
      title: heroTitle,
      description: heroDescription,
    },
    workspace: {
      setupState,
      rememberedWorkspace,
      step,
      selectedPath,
      cloneRemote,
      cloneTarget,
      createTarget,
      validation,
      clonePlan,
      cloneValidation,
      scaffoldPlan,
      busy,
      message,
      displayedCommand,
      workspaceActionGate,
    },
    readiness: {
      startupReadiness,
      prerequisiteReport,
      checksBusy,
      activeWorkspaceForChecks,
      piReport,
      piBusy,
      piError,
    },
    actions: {
      setStep,
      handlePickSelected: () => run((session, action) => session.pickSelected(action)),
      handleValidateSelected: () =>
        run((session, action) => session.validateSelected(selectedPath, action)),
      handleConnectSelected: () => run((session, action) => session.connect(selectedPath, action)),
      handlePickCloneDestination: () =>
        run((session, action) =>
          session.pickCloneDestination(cloneRemote, setupState?.recommendedPath, action),
        ),
      handlePrepareClone: () =>
        run((session, action) => session.prepareClone(cloneTarget, cloneRemote, action)),
      handleCloneRemoteChange,
      handleCloneTargetChange,
      handleClone: () => run((session, action) => session.confirmClone(cloneReview, action)),
      handlePickCreateDestination: () =>
        run((session, action) =>
          session.pickScaffoldDestination(setupState?.recommendedPath, action),
        ),
      handlePrepareScaffold: () =>
        run((session, action) => session.prepareScaffold(createTarget, action)),
      handleCreateScaffold: () =>
        run((session, action) => session.confirmScaffold(scaffoldReview, action)),
      refreshPrerequisites: (path?: string | null) =>
        workflow.current?.checkPrerequisites(path) ?? Promise.resolve(),
      refreshPiReadiness: () => workflow.current?.checkPiReadiness() ?? Promise.resolve(),
    },
  };
}

export type WorkspaceSetupFlow = ReturnType<typeof useWorkspaceSetupFlow>;
