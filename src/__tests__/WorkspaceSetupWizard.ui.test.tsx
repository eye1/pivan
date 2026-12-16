import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openUrl } from "@tauri-apps/plugin-opener";
import { runGithubAuthSetupGit } from "../services/workspace";
import { evaluateStartupReadiness } from "../features/onboarding/domain/startupReadiness";
import { evaluateWorkspaceActionGate } from "../features/onboarding/domain/workspaceActionGate";
import {
  useWorkspaceSetupFlow,
  type WorkspaceSetupFlow,
} from "../features/onboarding/hooks/useWorkspaceSetupFlow";
import { WorkspaceSetupWizard } from "../features/onboarding/ui/WorkspaceSetupWizard";
import type { PrerequisiteCheckResult } from "../shared/onboarding";
import {
  makeCloneReviewPlan,
  makePiReadiness,
  makeScaffoldReviewPlan,
  makeSetupCheck,
  makeSetupState,
  makeSetupValidation,
} from "./factories/workspaceSetup";
import { installClipboardMock } from "./test-utils";

vi.mock("../features/onboarding/hooks/useWorkspaceSetupFlow");
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  runGithubAuthSetupGit: vi.fn(),
}));

const validation = makeSetupValidation();
const remembered = makeSetupState({
  hasWorkspace: true,
  workspaceRoot: validation.path,
  validation,
});
const invalid = makeSetupValidation({
  valid: false,
  markers: [
    { label: "AGENTS.md", path: "/retained/AGENTS.md", kind: "file", exists: false },
    { label: "epics/", path: "/retained/epics", kind: "directory", exists: false },
  ],
  path: "/retained",
  errors: ["Missing file AGENTS.md"],
});

function prepare(
  workspaceOverrides: Partial<WorkspaceSetupFlow["workspace"]> = {},
  checks: PrerequisiteCheckResult[] = [],
) {
  const setupState = workspaceOverrides.setupState ?? makeSetupState();
  const prerequisiteReport = { checks, setupLog: [] };
  const piReport = makePiReadiness();
  const flow = {
    hero: setupState.hasWorkspace
      ? {
          eyebrow: "Workspace startup",
          title: "Opening your remembered Pivan workspace",
          description:
            "Review startup readiness without choosing or reconnecting the workspace again.",
        }
      : {
          eyebrow: "First-run setup",
          title: "Set up Pivan in a few safe steps",
          description: "Connect a compatible Pivan workspace repository.",
        },
    workspace: {
      setupState,
      step: "select",
      rememberedWorkspace: setupState.hasWorkspace,
      selectedPath: "",
      cloneRemote: setupState.cloneRemote,
      cloneTarget: setupState.recommendedPath,
      createTarget: setupState.recommendedPath,
      validation: null,
      clonePlan: null,
      cloneValidation: null,
      scaffoldPlan: null,
      busy: false,
      message: null,
      displayedCommand: setupState.cloneCommand.join(" "),
      workspaceActionGate: evaluateWorkspaceActionGate(prerequisiteReport, false),
      ...workspaceOverrides,
    },
    readiness: {
      startupReadiness: evaluateStartupReadiness({
        setupState,
        prerequisiteReport,
        piReport,
        prerequisiteBusy: false,
        piBusy: false,
      }),
      prerequisiteReport,
      piReport,
      activeWorkspaceForChecks: setupState.workspaceRoot,
      checksBusy: false,
      piBusy: false,
      piError: null,
    },
    actions: {
      setStep: vi.fn(),
      handlePickSelected: vi.fn(),
      handleValidateSelected: vi.fn(),
      handleConnectSelected: vi.fn(),
      handlePickCloneDestination: vi.fn(),
      handlePrepareClone: vi.fn(),
      handleCloneRemoteChange: vi.fn(),
      handleCloneTargetChange: vi.fn(),
      handleClone: vi.fn(),
      handlePickCreateDestination: vi.fn(),
      handlePrepareScaffold: vi.fn(),
      handleCreateScaffold: vi.fn(),
      refreshPrerequisites: vi.fn(),
      refreshPiReadiness: vi.fn(),
    },
  } satisfies WorkspaceSetupFlow;
  vi.mocked(useWorkspaceSetupFlow).mockReturnValue(flow);
  return flow;
}

const button = (name: string) => screen.getByRole("button", { name });
const wizard = (props: Partial<React.ComponentProps<typeof WorkspaceSetupWizard>> = {}) => (
  <WorkspaceSetupWizard onWorkspaceReady={vi.fn()} {...props} />
);

describe("workspace setup presentation", () => {
  beforeEach(() => vi.resetAllMocks());

  it("keeps Workspace, Prerequisites and Pi readiness in reading order and links installer docs", () => {
    prepare();
    render(wizard());
    const workspace = screen.getByRole("heading", { name: "Connect your Pivan workspace" });
    const prerequisites = screen.getByLabelText("Prerequisite checks");
    const pi = screen.getByLabelText("Pi readiness status");
    expect(
      workspace.compareDocumentPosition(prerequisites) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      prerequisites.compareDocumentPosition(pi) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Install Pivan.pkg")).toBeVisible();
    fireEvent.click(button("Open installer docs"));
    expect(openUrl).toHaveBeenCalledWith(
      "https://github.com/eye1/pivan/blob/main/SETUP.md#install",
    );
  });

  it("separates required failures from warning cards and disables controls across workspace steps", () => {
    const checks = [
      makeSetupCheck({ id: "github-access", title: "GitHub access", status: "failed" }),
      makeSetupCheck({ id: "python3", title: "Python 3", status: "failed" }),
      makeSetupCheck({
        id: "github-ssh",
        title: "GitHub SSH",
        severity: "warning",
        status: "failed",
      }),
      makeSetupCheck({
        id: "gh-auth",
        title: "GitHub CLI",
        severity: "warning",
        status: "warning",
      }),
    ];
    prepare({}, checks);
    const view = render(wizard());
    expect(
      screen.getByText("2 required checks need action before Pivan can run reliably."),
    ).toBeVisible();
    const required = screen.getByRole("heading", { name: "Required" }).parentElement!;
    const warnings = screen.getByRole("heading", { name: "Warnings" }).parentElement!;
    expect(within(required).getByRole("heading", { name: "GitHub access" })).toBeVisible();
    expect(within(warnings).getByRole("heading", { name: "GitHub SSH" })).toBeVisible();
    expect(within(warnings).getByRole("heading", { name: "GitHub CLI" })).toBeVisible();
    expect(screen.getByLabelText("Workspace action gate")).toHaveTextContent(
      "GitHub access: failed; Python 3: failed",
    );
    expect(button("Choose folder…")).toBeDisabled();
    const clone = prepare({ step: "clone" }, checks);
    view.rerender(wizard());
    expect(button("Choose parent folder…")).toBeDisabled();
    expect(screen.getByLabelText("Git clone remote")).toBeDisabled();
    expect(button("Confirm and run git clone")).toBeDisabled();
    fireEvent.click(button("Confirm and run git clone"));
    expect(clone.actions.handleClone).not.toHaveBeenCalled();
    prepare({ step: "create" }, checks);
    view.rerender(wizard());
    expect(button("Choose destination…")).toBeDisabled();
    expect(button("Create and use workspace")).toBeDisabled();
  });

  it("leads with SSH and keychain guidance with raw output collapsed", () => {
    prepare({}, [
      makeSetupCheck({
        id: "github-ssh",
        title: "GitHub SSH",
        severity: "warning",
        status: "failed",
        explanation: "Your SSH key is not authorized for GitHub yet.",
        outputSummary: "Permission denied (publickey).",
      }),
      makeSetupCheck({
        id: "github-keychain",
        title: "GitHub keychain access",
        severity: "warning",
        explanation: "macOS may ask whether git-credential-osxkeychain can use credentials.",
      }),
    ]);
    render(wizard());
    const ssh = screen.getByRole("heading", { name: "GitHub SSH" }).closest("article")!;
    expect(within(ssh).getByText(/SSH key is not authorized/)).toBeVisible();
    expect(
      within(ssh).getByText("Permission denied (publickey).").closest("details"),
    ).not.toHaveAttribute("open");
    expect(within(ssh).getByText("Raw command output")).toBeVisible();
    expect(screen.getByText(/git-credential-osxkeychain/)).toBeVisible();
  });

  it("exposes warning-card copy, docs and confirmed Git credential setup actions", async () => {
    const docsUrl = "https://example.com/gh";
    installClipboardMock();
    prepare({}, [
      makeSetupCheck({
        id: "gh-auth",
        title: "GitHub CLI",
        severity: "warning",
        status: "warning",
        remediationCommand: "gh auth login",
        docsUrl,
      }),
    ]);
    vi.mocked(runGithubAuthSetupGit).mockResolvedValue(
      makeSetupCheck({ outputSummary: "configured git credential helper" }),
    );
    render(wizard());
    fireEvent.click(button("Copy fix"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("gh auth login");
    fireEvent.click(button("Copy gh auth setup-git"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("gh auth setup-git");
    using confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(button("Run gh setup-git"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(runGithubAuthSetupGit).toHaveBeenCalledWith(true);
    expect(await screen.findByText("configured git credential helper")).toBeVisible();
    fireEvent.click(button("Open docs"));
    expect(openUrl).toHaveBeenCalledWith(docsUrl);
  });

  it("shows remembered workspace instead of any selection, clone or create controls", () => {
    prepare({ setupState: remembered });
    render(wizard());
    expect(screen.getByLabelText("Startup readiness for remembered workspace")).toBeVisible();
    expect(screen.getByLabelText("Remembered workspace folder")).toHaveTextContent(validation.path);
    expect(
      screen.getByRole("heading", { name: "Opening your remembered Pivan workspace" }),
    ).toBeVisible();
    expect(screen.queryByText("First-run setup")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tablist", { name: "Workspace setup options" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose folder…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use this workspace" })).not.toBeInTheDocument();
  });

  it("keeps the managed Python blocker visible after Continue anyway and allows retry for the same root", () => {
    const python = makeSetupCheck({
      id: "python3",
      title: "Pivan-managed Python",
      status: "failed",
      explanation: "Repair /Library/Pivan/python/bin/python3 with Install Pivan.pkg.",
      docsUrl: "https://github.com/eye1/pivan/blob/main/SETUP.md#install",
    });
    const flow = prepare({ setupState: remembered }, [python]);
    const onContinueAnyway = vi.fn();
    const view = render(wizard({ onContinueAnyway }));
    const card = screen.getByRole("heading", { name: python.title }).closest("article")!;
    expect(card).toHaveTextContent(python.explanation);
    expect(within(card).queryByRole("button", { name: "Copy fix" })).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Open docs" }));
    expect(openUrl).toHaveBeenCalledWith(python.docsUrl);
    fireEvent.click(button("Continue anyway for this launch"));
    expect(onContinueAnyway).toHaveBeenCalledTimes(1);
    view.rerender(wizard({ onContinueAnyway, continuedAnyway: true }));
    expect(screen.getByText(/Failed checks remain visible and retryable/)).toBeVisible();
    expect(screen.getByText("Startup blocker: Pivan-managed Python")).toBeVisible();
    fireEvent.click(button("Retry checks"));
    expect(flow.actions.refreshPrerequisites).toHaveBeenCalledWith(validation.path);
    expect(runGithubAuthSetupGit).not.toHaveBeenCalled();
    prepare({ setupState: remembered }, [{ ...python, status: "passed" }]);
    view.rerender(wizard({ continuedAnyway: true }));
    expect(screen.getByText("All strict startup checks passed.")).toBeVisible();
    expect(screen.queryByLabelText("Startup blockers")).not.toBeInTheDocument();
  });

  it("shows invalid folder markers and enables connect only for valid markers", () => {
    prepare({ selectedPath: invalid.path, validation: invalid });
    const view = render(wizard());
    expect(screen.getByLabelText("Selected workspace folder")).toHaveTextContent(invalid.path);
    expect(screen.getByLabelText("Workspace validation markers")).toHaveTextContent("AGENTS.md");
    expect(screen.getByLabelText("Workspace validation markers")).toHaveTextContent("epics/");
    expect(button("Recheck selected folder")).toBeEnabled();
    expect(button("Use this workspace")).toBeDisabled();
    prepare({ selectedPath: validation.path, validation });
    view.rerender(wizard());
    expect(button("Use this workspace")).toBeEnabled();
  });

  it("only enables clone after a usable review and shows the incompatible result's retained path and markers", () => {
    const plan = makeCloneReviewPlan();
    const confirm = () => button("Confirm and run git clone");
    const flow = prepare({ step: "clone" });
    const view = render(wizard());
    expect(confirm()).toBeDisabled();
    expect(screen.getByLabelText("Clone target path")).toHaveValue(plan.targetPath);
    expect(screen.getByLabelText("Clone command preview")).toHaveTextContent(
      plan.command.join(" "),
    );
    fireEvent.change(screen.getByLabelText("Clone target path"), { target: { value: "/manual" } });
    expect(flow.actions.handleCloneTargetChange).toHaveBeenCalledWith("/manual");
    prepare({
      step: "clone",
      clonePlan: { ...plan, canClone: false, errors: ["Target path already exists"] },
    });
    view.rerender(wizard());
    expect(screen.getByText("Target path already exists")).toBeVisible();
    expect(confirm()).toBeDisabled();
    prepare({ step: "clone", clonePlan: plan, cloneValidation: invalid });
    view.rerender(wizard());
    expect(confirm()).toBeEnabled();
    const compatibility = screen.getByLabelText("Cloned workspace compatibility");
    expect(compatibility).toHaveTextContent(invalid.path);
    expect(compatibility).toHaveTextContent("Missing file AGENTS.md");
  });

  it("shows the scaffold counts and exact destination before enabling creation", () => {
    const flow = prepare({ step: "create" });
    const view = render(wizard());
    expect(button("Create and use workspace")).toBeDisabled();
    fireEvent.click(button("Choose destination…"));
    expect(flow.actions.handlePickCreateDestination).toHaveBeenCalledTimes(1);
    const scaffoldPlan = makeScaffoldReviewPlan({ targetPath: "/new-parent/workspace" });
    prepare({ step: "create", scaffoldPlan, createTarget: scaffoldPlan.targetPath });
    view.rerender(wizard());
    expect(screen.getByLabelText("Scaffold target folder")).toHaveTextContent(
      scaffoldPlan.targetPath,
    );
    expect(screen.getByLabelText("Scaffold summary")).toHaveTextContent(
      "52 files and 20 folders; local git only, no remote",
    );
    expect(button("Create and use workspace")).toBeEnabled();
  });
});
