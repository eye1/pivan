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
  type ConnectedWorkspace,
  type ReviewedPlan,
} from "../application/setupWorkflow";
import { evaluateWorkspaceActionGate } from "../domain/workspaceActionGate";
import { formatError } from "../../../lib/format";
import { captureStartupDiagnostics } from "../diagnostics";
import { evaluateStartupReadiness } from "../domain/startupReadiness";
import {
  formatCommand,
  joinPath,
  lastPathSegment,
  parentPath,
  repositoryNameFromRemote,
} from "../domain/workspaceSetupHelpers";

export type SetupStep = "select" | "clone" | "create";

type UseWorkspaceSetupFlowOptions = {
  onWorkspaceReady: (summary: WorkspaceSummary) => void;
  onStartupReady?: () => void;
};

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
  const workflow = useRef<ReturnType<typeof createSetupWorkflow<WorkspaceSummary>> | null>(null);
  const [prerequisiteReport, setPrerequisiteReport] = useState<PrerequisiteCheckReport | null>(
    null,
  );
  const [piReport, setPiReport] = useState<PiReadinessReport | null>(null);
  const [piBusy, setPiBusy] = useState(true);
  const [piError, setPiError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checksBusy, setChecksBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refreshPrerequisites = async (workspacePath?: string | null) => {
    const session = workflow.current;
    if (!session?.isActive()) return;
    setChecksBusy(true);
    try {
      const report = await setupNative.runPrerequisiteChecks(workspacePath || undefined);
      if (session.isActive()) setPrerequisiteReport(report);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "run prerequisite checks"));
    } finally {
      if (session.isActive()) setChecksBusy(false);
    }
  };

  const refreshPiReadiness = async () => {
    const session = workflow.current;
    if (!session?.isActive()) return;
    setPiBusy(true);
    setPiError(null);
    try {
      const report = await setupNative.runPiReadinessCheck();
      if (session.isActive()) setPiReport(report);
    } catch (error) {
      if (session.isActive()) setPiError(formatError(error, "check Pi readiness"));
    } finally {
      if (session.isActive()) setPiBusy(false);
    }
  };

  useEffect(() => {
    const session = createSetupWorkflow(setupNative);
    workflow.current = session;
    void setupNative
      .getWorkspaceSetupState()
      .then((state) => {
        if (!session.isActive()) return;
        setSetupState(state);
        if (state.workspaceRoot) {
          setSelectedPath(state.workspaceRoot);
          setValidation(state.validation);
        }
        setCloneRemote(state.cloneRemote);
        setCloneTarget(state.recommendedPath);
        setCreateTarget(state.recommendedPath);
        setCloneReview(null);
        const leaveOptionalScaffoldReviewEmpty = () => undefined;
        void session
          .prepareScaffold(state.recommendedPath)
          .then((review) => {
            if (review) setScaffoldReview(review);
          })
          .catch(leaveOptionalScaffoldReviewEmpty);
        void refreshPrerequisites(state.workspaceRoot);
        void refreshPiReadiness();
      })
      .catch((error) => {
        if (session.isActive()) setMessage(formatError(error, "load workspace setup"));
      });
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

  const guardWorkspaceAction = () => {
    if (!workspaceActionGate.blocked) return false;
    setMessage(
      workspaceActionGate.summary ??
        "Resolve required setup prerequisites before selecting, cloning, or creating a workspace.",
    );
    return true;
  };

  const publishConnectedWorkspace = (result: ConnectedWorkspace<WorkspaceSummary>) => {
    setSetupState(result.setupState);
    setSelectedPath(result.summary.root);
    setValidation(result.setupState.validation);
    onWorkspaceReady(result.summary);
  };

  const validateSelectedPath = async (path: string) => {
    const session = workflow.current;
    const result = await setupNative.validateWorkspaceRoot(path);
    if (!session?.isActive()) return;
    setValidation(result);
    setMessage(
      result.valid
        ? "Workspace markers look good. You can connect this folder."
        : "This folder is not a compatible Pivan workspace yet.",
    );
    if (result.valid) {
      await refreshPrerequisites(path);
    }
  };

  const handlePickSelected = async () => {
    const session = workflow.current;
    if (!session?.isActive() || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const path = await setupNative.pickWorkspaceRoot();
      if (!session.isActive()) return;
      if (!path) {
        setMessage("Choose a folder to validate an existing Pivan workspace.");
        return;
      }
      setSelectedPath(path);
      setValidation(null);
      await validateSelectedPath(path);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "choose workspace folder"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
  };

  const handleValidateSelected = async () => {
    const session = workflow.current;
    if (!session?.isActive() || !selectedPath || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      await validateSelectedPath(selectedPath);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "validate workspace"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
  };

  const handleConnectSelected = async () => {
    const session = workflow.current;
    if (!session?.isActive() || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await session.connect(selectedPath, workspaceActionGate);
      if (result) publishConnectedWorkspace(result);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "connect workspace"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
  };

  const prepareCloneTarget = async (targetPath: string, remote = cloneRemote) => {
    const review = await workflow.current?.prepareClone(targetPath, remote);
    if (!review) return;
    setCloneReview(review);
    const { plan } = review;
    setMessage(
      plan.canClone
        ? "Review the command below, then confirm only if this target path is correct."
        : "Clone target needs attention before git clone can run.",
    );
  };

  const handlePickCloneDestination = async () => {
    const session = workflow.current;
    if (!session?.isActive() || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const selectedParent = await setupNative.pickDirectory(
        "Choose destination folder for repository clone",
      );
      if (!session.isActive()) return;
      if (!selectedParent) {
        setMessage("Choose a destination folder before reviewing the clone command.");
        return;
      }
      const targetPath = joinPath(
        selectedParent,
        repositoryNameFromRemote(cloneRemote) ?? lastPathSegment(setupState?.recommendedPath),
      );
      setCloneTarget(targetPath);
      setCloneTargetTouched(false);
      session.invalidateClone();
      setCloneReview(null);
      setCloneValidation(null);
      await prepareCloneTarget(targetPath, cloneRemote);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "choose clone destination"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
  };

  const handlePrepareClone = async () => {
    const session = workflow.current;
    if (!session?.isActive() || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      await prepareCloneTarget(cloneTarget, cloneRemote);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "prepare clone"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
  };

  const handleCloneRemoteChange = (remote: string) => {
    workflow.current?.invalidateClone();
    setCloneRemote(remote);
    setCloneReview(null);
    setCloneValidation(null);
    if (!cloneTargetTouched) {
      const name = repositoryNameFromRemote(remote);
      const base = parentPath(cloneTarget || setupState?.recommendedPath || "");
      if (name && base) setCloneTarget(joinPath(base, name));
    }
  };

  const handleCloneTargetChange = (targetPath: string) => {
    workflow.current?.invalidateClone();
    setCloneTarget(targetPath);
    setCloneTargetTouched(true);
    setCloneReview(null);
    setCloneValidation(null);
  };

  const handleClone = async () => {
    const session = workflow.current;
    if (!session?.isActive() || !clonePlan || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await session.confirmClone(cloneReview, workspaceActionGate);
      if (!result) return;
      if (result.kind === "incompatible") {
        setCloneValidation(result.validation);
        setMessage(result.message);
        return;
      }
      publishConnectedWorkspace(result);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "clone workspace"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
  };

  const prepareScaffoldTarget = async (targetPath: string) => {
    const review = await workflow.current?.prepareScaffold(targetPath);
    if (!review) return;
    setScaffoldReview(review);
    const { plan } = review;
    setMessage(
      plan.canCreate
        ? "Review the scaffold summary, then confirm only if this empty destination is correct."
        : "Scaffold destination needs attention before Pivan can create files.",
    );
  };

  const handlePickCreateDestination = async () => {
    const session = workflow.current;
    if (!session?.isActive() || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const selectedParent = await setupNative.pickDirectory(
        "Choose destination folder for new Pivan workspace",
      );
      if (!session.isActive()) return;
      if (!selectedParent) {
        setMessage("Choose a destination folder before reviewing the workspace scaffold.");
        return;
      }
      const targetPath = joinPath(selectedParent, lastPathSegment(setupState?.recommendedPath));
      setCreateTarget(targetPath);
      session.invalidateScaffold();
      setScaffoldReview(null);
      await prepareScaffoldTarget(targetPath);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "choose scaffold destination"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
  };

  const handlePrepareScaffold = async () => {
    const session = workflow.current;
    if (!session?.isActive() || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      await prepareScaffoldTarget(createTarget);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "prepare workspace scaffold"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
  };

  const handleCreateScaffold = async () => {
    const session = workflow.current;
    if (!session?.isActive() || !scaffoldPlan || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await session.confirmScaffold(scaffoldReview, workspaceActionGate);
      if (result) publishConnectedWorkspace(result);
    } catch (error) {
      if (session.isActive()) setMessage(formatError(error, "create workspace scaffold"));
    } finally {
      if (session.isActive()) setBusy(false);
    }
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
      handlePickSelected,
      handleValidateSelected,
      handleConnectSelected,
      handlePickCloneDestination,
      handlePrepareClone,
      handleCloneRemoteChange,
      handleCloneTargetChange,
      handleClone,
      handlePickCreateDestination,
      handlePrepareScaffold,
      handleCreateScaffold,
      refreshPrerequisites,
      refreshPiReadiness,
    },
  };
}

export type WorkspaceSetupFlow = ReturnType<typeof useWorkspaceSetupFlow>;
