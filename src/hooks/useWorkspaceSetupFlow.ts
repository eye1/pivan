import { useEffect, useMemo, useState } from "react";
import type {
  PiReadinessReport,
  PrerequisiteCheckReport,
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
  WorkspaceSummary,
  WorkspaceValidationResult,
} from "../types";
import {
  cloneWorkspace,
  createWorkspaceScaffold,
  getWorkspaceSetupState,
  pickDirectory,
  pickWorkspaceRoot,
  prepareWorkspaceClone,
  prepareWorkspaceScaffold,
  runPrerequisiteChecks,
  selectWorkspaceRoot,
  validateWorkspaceRoot,
} from "../services/workspace";
import { formatError } from "../lib/format";
import { captureStartupDiagnostics } from "../lib/startupDiagnostics";
import { evaluateStartupReadiness } from "../lib/startupReadiness";
import { runPiReadinessCheck } from "../services/piReadiness";
import {
  formatCommand,
  joinPath,
  lastPathSegment,
  parentPath,
  repositoryNameFromRemote,
} from "../lib/workspaceSetupHelpers";

export type SetupStep = "select" | "clone" | "create";

const WORKSPACE_ACTION_PREREQUISITES = new Set(["git", "github-access", "python3"]);

type WorkspaceActionGate = {
  blocked: boolean;
  checking: boolean;
  reasons: string[];
  summary: string | null;
};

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
  const [clonePlan, setClonePlan] = useState<WorkspaceClonePlan | null>(null);
  const [cloneValidation, setCloneValidation] = useState<WorkspaceValidationResult | null>(null);
  const [scaffoldPlan, setScaffoldPlan] = useState<WorkspaceScaffoldPlan | null>(null);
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
    setChecksBusy(true);
    try {
      const report = await runPrerequisiteChecks(workspacePath || undefined);
      setPrerequisiteReport(report);
    } catch (error) {
      setMessage(formatError(error, "run prerequisite checks"));
    } finally {
      setChecksBusy(false);
    }
  };

  const refreshPiReadiness = async () => {
    setPiBusy(true);
    setPiError(null);
    try {
      setPiReport(await runPiReadinessCheck());
    } catch (error) {
      setPiError(formatError(error, "check Pi readiness"));
    } finally {
      setPiBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void getWorkspaceSetupState()
      .then((state) => {
        if (cancelled) return;
        setSetupState(state);
        if (state.workspaceRoot) {
          setSelectedPath(state.workspaceRoot);
          setValidation(state.validation);
        }
        setCloneRemote(state.cloneRemote);
        setCloneTarget(state.recommendedPath);
        setCreateTarget(state.recommendedPath);
        setClonePlan({
          remote: state.cloneRemote,
          targetPath: state.recommendedPath,
          parentPath: "",
          command: state.cloneCommand,
          canClone: false,
          targetExists: false,
          errors: [],
        });
        void prepareWorkspaceScaffold(state.recommendedPath)
          .then(setScaffoldPlan)
          .catch(() => undefined);
        void refreshPrerequisites(state.workspaceRoot);
        void refreshPiReadiness();
      })
      .catch((error) => {
        if (!cancelled) setMessage(formatError(error, "load workspace setup"));
      });
    return () => {
      cancelled = true;
    };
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
  const workspaceActionGate = useMemo<WorkspaceActionGate>(() => {
    if (checksBusy || !prerequisiteReport) {
      return {
        blocked: true,
        checking: true,
        reasons: ["Prerequisite checks are still running."],
        summary: "Workspace actions unlock after Git, GitHub access, and Python checks finish.",
      };
    }
    const blockers = prerequisiteReport.checks.filter(
      (check) => WORKSPACE_ACTION_PREREQUISITES.has(check.id) && check.status !== "passed",
    );
    const reasons = blockers.map((check) => `${check.title}: ${check.status}`);
    return {
      blocked: blockers.length > 0,
      checking: false,
      reasons,
      summary: blockers.length ? `Resolve required setup first: ${reasons.join("; ")}.` : null,
    };
  }, [checksBusy, prerequisiteReport]);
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

  const refreshConnectedSetupState = async (summary: WorkspaceSummary) => {
    const refreshed = await getWorkspaceSetupState();
    setSetupState(refreshed);
    setSelectedPath(summary.root);
    setValidation(refreshed.validation);
    return refreshed;
  };

  const validateSelectedPath = async (path: string) => {
    const result = await validateWorkspaceRoot(path);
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
    if (guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const path = await pickWorkspaceRoot();
      if (!path) {
        setMessage("Choose a folder to validate an existing Pivan workspace.");
        return;
      }
      setSelectedPath(path);
      setValidation(null);
      await validateSelectedPath(path);
    } catch (error) {
      setMessage(formatError(error, "choose workspace folder"));
    } finally {
      setBusy(false);
    }
  };

  const handleValidateSelected = async () => {
    if (!selectedPath || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      await validateSelectedPath(selectedPath);
    } catch (error) {
      setMessage(formatError(error, "validate workspace"));
    } finally {
      setBusy(false);
    }
  };

  const handleConnectSelected = async () => {
    if (guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const summary = await selectWorkspaceRoot(selectedPath);
      await refreshConnectedSetupState(summary);
      onWorkspaceReady(summary);
    } catch (error) {
      setMessage(formatError(error, "connect workspace"));
    } finally {
      setBusy(false);
    }
  };

  const prepareCloneTarget = async (targetPath: string, remote = cloneRemote) => {
    const plan = await prepareWorkspaceClone(targetPath, remote);
    setClonePlan(plan);
    setMessage(
      plan.canClone
        ? "Review the command below, then confirm only if this target path is correct."
        : "Clone target needs attention before git clone can run.",
    );
  };

  const handlePickCloneDestination = async () => {
    if (guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const selectedParent = await pickDirectory("Choose destination folder for repository clone");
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
      setClonePlan(null);
      setCloneValidation(null);
      await prepareCloneTarget(targetPath, cloneRemote);
    } catch (error) {
      setMessage(formatError(error, "choose clone destination"));
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareClone = async () => {
    if (guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      await prepareCloneTarget(cloneTarget, cloneRemote);
    } catch (error) {
      setMessage(formatError(error, "prepare clone"));
    } finally {
      setBusy(false);
    }
  };

  const handleCloneRemoteChange = (remote: string) => {
    setCloneRemote(remote);
    setClonePlan(null);
    setCloneValidation(null);
    if (!cloneTargetTouched) {
      const name = repositoryNameFromRemote(remote);
      const base = parentPath(cloneTarget || setupState?.recommendedPath || "");
      if (name && base) setCloneTarget(joinPath(base, name));
    }
  };

  const handleCloneTargetChange = (targetPath: string) => {
    setCloneTarget(targetPath);
    setCloneTargetTouched(true);
    setClonePlan(null);
    setCloneValidation(null);
  };

  const handleClone = async () => {
    if (!clonePlan || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await cloneWorkspace(clonePlan.targetPath, true, clonePlan.remote);
      if (!result.selected || !result.workspace) {
        setCloneValidation(result.validation);
        setMessage(
          `Clone completed, but the repository is not a compatible Pivan workspace. The cloned files were retained at ${result.targetPath}.`,
        );
        return;
      }
      await refreshConnectedSetupState(result.workspace);
      onWorkspaceReady(result.workspace);
    } catch (error) {
      setMessage(formatError(error, "clone workspace"));
    } finally {
      setBusy(false);
    }
  };

  const prepareScaffoldTarget = async (targetPath: string) => {
    const plan = await prepareWorkspaceScaffold(targetPath);
    setScaffoldPlan(plan);
    setMessage(
      plan.canCreate
        ? "Review the scaffold summary, then confirm only if this empty destination is correct."
        : "Scaffold destination needs attention before Pivan can create files.",
    );
  };

  const handlePickCreateDestination = async () => {
    if (guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const selectedParent = await pickDirectory(
        "Choose destination folder for new Pivan workspace",
      );
      if (!selectedParent) {
        setMessage("Choose a destination folder before reviewing the workspace scaffold.");
        return;
      }
      const targetPath = joinPath(selectedParent, lastPathSegment(setupState?.recommendedPath));
      setCreateTarget(targetPath);
      setScaffoldPlan(null);
      await prepareScaffoldTarget(targetPath);
    } catch (error) {
      setMessage(formatError(error, "choose scaffold destination"));
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareScaffold = async () => {
    if (guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      await prepareScaffoldTarget(createTarget);
    } catch (error) {
      setMessage(formatError(error, "prepare workspace scaffold"));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateScaffold = async () => {
    if (!scaffoldPlan || guardWorkspaceAction()) return;
    setBusy(true);
    setMessage(null);
    try {
      const summary = await createWorkspaceScaffold(scaffoldPlan.targetPath, true);
      await refreshConnectedSetupState(summary);
      onWorkspaceReady(summary);
    } catch (error) {
      setMessage(formatError(error, "create workspace scaffold"));
    } finally {
      setBusy(false);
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
