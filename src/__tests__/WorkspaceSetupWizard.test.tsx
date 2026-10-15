import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { WorkspaceSetupWizard } from "../features/onboarding/ui/WorkspaceSetupWizard";
import { installClipboardMock } from "./test-utils";

const {
  mockGetSetupState,
  mockValidateWorkspaceRoot,
  mockPickWorkspaceRoot,
  mockPickDirectory,
  mockSelectWorkspaceRoot,
  mockPrepareWorkspaceClone,
  mockCloneWorkspace,
  mockPrepareWorkspaceScaffold,
  mockCreateWorkspaceScaffold,
  mockRunPrerequisiteChecks,
  mockRunGithubAuthSetupGit,
  mockRunPiReadinessCheck,
  mockOpenUrl,
} = vi.hoisted(() => ({
  mockGetSetupState: vi.fn(),
  mockValidateWorkspaceRoot: vi.fn(),
  mockPickWorkspaceRoot: vi.fn(),
  mockPickDirectory: vi.fn(),
  mockSelectWorkspaceRoot: vi.fn(),
  mockPrepareWorkspaceClone: vi.fn(),
  mockCloneWorkspace: vi.fn(),
  mockPrepareWorkspaceScaffold: vi.fn(),
  mockCreateWorkspaceScaffold: vi.fn(),
  mockRunPrerequisiteChecks: vi.fn(),
  mockRunGithubAuthSetupGit: vi.fn(),
  mockRunPiReadinessCheck: vi.fn(),
  mockOpenUrl: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  getWorkspaceSetupState: () => mockGetSetupState(),
  validateWorkspaceRoot: (path: string) => mockValidateWorkspaceRoot(path),
  pickWorkspaceRoot: () => mockPickWorkspaceRoot(),
  pickDirectory: (title: string) => mockPickDirectory(title),
  selectWorkspaceRoot: (path: string) => mockSelectWorkspaceRoot(path),
  prepareWorkspaceClone: (targetPath?: string, remote?: string) =>
    mockPrepareWorkspaceClone(targetPath, remote),
  cloneWorkspace: (targetPath: string, confirmed: boolean, remote?: string) =>
    mockCloneWorkspace(targetPath, confirmed, remote),
  prepareWorkspaceScaffold: (targetPath?: string) => mockPrepareWorkspaceScaffold(targetPath),
  createWorkspaceScaffold: (targetPath: string, confirmed: boolean) =>
    mockCreateWorkspaceScaffold(targetPath, confirmed),
  runPrerequisiteChecks: (workspacePath?: string) => mockRunPrerequisiteChecks(workspacePath),
  runGithubAuthSetupGit: (confirmed: boolean) => mockRunGithubAuthSetupGit(confirmed),
}));

vi.mock("../services/piReadiness", () => ({
  runPiReadinessCheck: () => mockRunPiReadinessCheck(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (url: string) => mockOpenUrl(url),
}));

vi.mock("../features/session-interaction/ui/PiAuthDialog", () => ({
  PiAuthDialog: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Pi login dialog">
      <button type="button" onClick={onClose}>
        Close Pi login
      </button>
    </div>
  ),
}));

const selectedWorkspaceSummary = { root: "/workspace", epics: [], repos: [] };

const cloneRemoteOptions = [
  {
    id: "ssh",
    label: "SSH (default)",
    remote: "git@github.com:OWNER/pivan-workspace.git",
    isDefault: true,
  },
  {
    id: "https",
    label: "HTTPS",
    remote: "https://github.com/OWNER/pivan-workspace.git",
    isDefault: false,
  },
];

const selectedWorkspaceSetupState = {
  hasWorkspace: true,
  workspaceRoot: "/workspace",
  validation: {
    path: "/workspace",
    valid: true,
    markers: [
      {
        label: "AGENTS.md",
        path: "/workspace/AGENTS.md",
        kind: "file",
        exists: true,
      },
    ],
    errors: [],
  },
  recommendedPath: "/Users/dev/IdeaProjects/pivan-workspace",
  cloneRemote: "git@github.com:OWNER/pivan-workspace.git",
  cloneCommand: [
    "git",
    "clone",
    "git@github.com:OWNER/pivan-workspace.git",
    "/Users/dev/IdeaProjects/pivan-workspace",
  ],
  cloneRemoteOptions,
};

const readyPrerequisiteReport = {
  checks: [
    {
      id: "git",
      title: "Git",
      severity: "required",
      status: "passed",
      explanation: "Git is available.",
      command: "git --version",
      outputSummary: "git version 2.0",
      remediationCommand: null,
      docsUrl: "https://example.com/docs",
      retryable: true,
    },
    {
      id: "github-access",
      title: "GitHub access",
      severity: "required",
      status: "passed",
      explanation: "SSH and HTTPS/GitHub CLI are ready.",
      command: "ssh -T git@github.com or gh auth status --hostname github.com",
      outputSummary: "GitHub SSH: passed; GitHub CLI HTTPS auth: passed",
      remediationCommand: null,
      docsUrl: "https://example.com/setup",
      retryable: true,
    },
    {
      id: "github-ssh",
      title: "GitHub SSH",
      severity: "warning",
      status: "passed",
      explanation: "GitHub SSH is ready.",
      command: "ssh -T git@github.com",
      outputSummary: "authenticated",
      remediationCommand: null,
      docsUrl: "https://example.com/ssh",
      retryable: true,
    },
    {
      id: "gh-auth",
      title: "GitHub CLI",
      severity: "warning",
      status: "passed",
      explanation: "gh is authenticated.",
      command: "gh auth status",
      outputSummary: "Logged in",
      remediationCommand: null,
      docsUrl: "https://example.com/gh",
      retryable: true,
    },
    {
      id: "pi-cli",
      title: "Pi CLI",
      severity: "required",
      status: "passed",
      explanation: "Pi is installed.",
      command: "pi --version",
      outputSummary: "pi 1.0.0",
      remediationCommand: null,
      docsUrl: "https://example.com/pi",
      retryable: true,
    },
    {
      id: "harness-validation",
      title: "Harness validation",
      severity: "required",
      status: "passed",
      explanation: "Harness validation passed.",
      command: "pivan-harness validate-harness-core",
      outputSummary: "valid",
      remediationCommand: null,
      docsUrl: "https://example.com/harness",
      retryable: true,
    },
  ],
  setupLog: [],
};

const readyPiReport = {
  status: "ready",
  summary: "Pi is ready for Pivan AI sessions.",
  piPath: "/usr/local/bin/pi",
  version: "0.78.0",
  selectedModel: "anthropic/claude-sonnet-4",
  modelCount: 1,
  agentDir: "/Users/dev/.pi/agent",
  smokeCommand: "pi --tools read,grep,find,ls --no-session -p 'Reply with READY.'",
  checks: [],
  setupLog: [],
};

const setupState = {
  hasWorkspace: false,
  workspaceRoot: null,
  validation: null,
  recommendedPath: "/Users/dev/IdeaProjects/pivan-workspace",
  cloneRemote: "git@github.com:OWNER/pivan-workspace.git",
  cloneCommand: [
    "git",
    "clone",
    "git@github.com:OWNER/pivan-workspace.git",
    "/Users/dev/IdeaProjects/pivan-workspace",
  ],
  cloneRemoteOptions,
};

describe("WorkspaceSetupWizard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSetupState.mockResolvedValue(setupState);
    mockPickWorkspaceRoot.mockResolvedValue(null);
    mockPickDirectory.mockResolvedValue(null);
    mockPrepareWorkspaceScaffold.mockResolvedValue({
      targetPath: setupState.recommendedPath,
      parentPath: "/Users/dev/IdeaProjects",
      canCreate: false,
      targetExists: false,
      targetEmpty: false,
      fileCount: 10,
      directoryCount: 5,
      entries: [],
      errors: [],
    });
    mockRunPrerequisiteChecks.mockResolvedValue({
      checks: [
        {
          id: "git",
          title: "Git",
          severity: "required",
          status: "passed",
          explanation: "Git is available.",
          command: "git --version",
          outputSummary: "git version 2.0",
          remediationCommand: null,
          docsUrl: "https://example.com/docs",
          retryable: true,
        },
        {
          id: "github-access",
          title: "GitHub access",
          severity: "required",
          status: "passed",
          explanation: "GitHub access is ready.",
          command: "ssh -T git@github.com or gh auth status --hostname github.com",
          outputSummary: "GitHub SSH: passed; GitHub CLI HTTPS auth: warning",
          remediationCommand: null,
          docsUrl: "https://example.com/setup",
          retryable: true,
        },
        {
          id: "gh-auth",
          title: "GitHub CLI",
          severity: "warning",
          status: "warning",
          explanation: "gh is optional.",
          command: "gh auth status",
          outputSummary: "not logged in",
          remediationCommand: "gh auth login",
          docsUrl: "https://example.com/gh",
          retryable: true,
        },
        {
          id: "python3",
          title: "Python 3",
          severity: "required",
          status: "passed",
          explanation: "Python 3.12 is available.",
          command: "python3 --version",
          outputSummary: "Python 3.12.14",
          remediationCommand: null,
          docsUrl: "https://example.com/python",
          retryable: true,
        },
      ],
      setupLog: ["Git: passed via `git --version`"],
    });
    mockRunPiReadinessCheck.mockResolvedValue(readyPiReport);
    mockRunGithubAuthSetupGit.mockResolvedValue({
      id: "gh-setup-git",
      title: "GitHub Git credential setup",
      severity: "warning",
      status: "passed",
      explanation: "GitHub CLI configured Git credential integration.",
      command: "gh auth setup-git",
      outputSummary: "configured git credential helper",
      remediationCommand: null,
      docsUrl: null,
      retryable: true,
    });
  });

  it("validates and connects an existing workspace only after markers pass", async () => {
    const onWorkspaceReady = vi.fn();
    mockValidateWorkspaceRoot.mockResolvedValue({
      path: "/workspace",
      valid: true,
      markers: [
        {
          label: "AGENTS.md",
          path: "/workspace/AGENTS.md",
          kind: "file",
          exists: true,
        },
      ],
      errors: [],
    });
    mockSelectWorkspaceRoot.mockResolvedValue(selectedWorkspaceSummary);
    mockGetSetupState
      .mockResolvedValueOnce(setupState)
      .mockResolvedValueOnce(selectedWorkspaceSetupState);

    render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);

    mockPickWorkspaceRoot.mockResolvedValue("/workspace");

    expect(await screen.findByText("Prerequisite checks")).toBeDefined();
    expect(screen.queryByLabelText(/Existing/)).toBeNull();
    expect(screen.getByRole("button", { name: "Use this workspace" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await screen.findByText("Workspace markers look good. You can connect this folder.");
    await waitFor(() => expect(mockRunPrerequisiteChecks).toHaveBeenCalledWith("/workspace"));
    expect(screen.getByLabelText("Selected workspace folder")).toHaveTextContent("/workspace");

    fireEvent.click(screen.getByRole("button", { name: "Use this workspace" }));
    await waitFor(() => expect(mockSelectWorkspaceRoot).toHaveBeenCalledWith("/workspace"));
    expect(onWorkspaceReady).toHaveBeenCalledWith(selectedWorkspaceSummary);
  });

  it("refreshes setup state and clears the workspace blocker after connecting a valid selected workspace", async () => {
    const onWorkspaceReady = vi.fn();
    const onStartupReady = vi.fn();
    mockRunPrerequisiteChecks.mockResolvedValue(readyPrerequisiteReport);
    mockValidateWorkspaceRoot.mockResolvedValue(selectedWorkspaceSetupState.validation);
    mockSelectWorkspaceRoot.mockResolvedValue(selectedWorkspaceSummary);
    mockPickWorkspaceRoot.mockResolvedValue("/workspace");
    mockGetSetupState
      .mockResolvedValueOnce(setupState)
      .mockResolvedValueOnce(selectedWorkspaceSetupState);

    render(
      <WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} onStartupReady={onStartupReady} />,
    );

    expect(await screen.findByLabelText("Startup blockers")).toBeTruthy();
    expect(screen.getByText("Startup blocker: Workspace")).toBeTruthy();
    // The workspace blocker renders before asynchronous prerequisite checks unlock the picker.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Choose folder…" })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await screen.findByText("Workspace markers look good. You can connect this folder.");

    fireEvent.click(screen.getByRole("button", { name: "Use this workspace" }));

    await waitFor(() => expect(onWorkspaceReady).toHaveBeenCalledWith(selectedWorkspaceSummary));
    await waitFor(() => expect(onStartupReady).toHaveBeenCalledTimes(1));
    expect(mockGetSetupState).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText("Startup blockers")).toBeNull();
    expect(screen.getByText("All strict startup checks passed.")).toBeTruthy();
  });

  it("bypasses first-run selection controls for a remembered workspace on relaunch", async () => {
    const onStartupReady = vi.fn();
    mockGetSetupState.mockResolvedValue(selectedWorkspaceSetupState);
    mockRunPrerequisiteChecks.mockResolvedValue(readyPrerequisiteReport);

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} onStartupReady={onStartupReady} />);

    await waitFor(() => expect(mockRunPrerequisiteChecks).toHaveBeenCalledWith("/workspace"));

    expect(screen.getByLabelText("Remembered workspace folder")).toHaveTextContent("/workspace");
    expect(screen.getByLabelText("Startup readiness for remembered workspace")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Opening your remembered Pivan workspace" }),
    ).toBeTruthy();
    expect(screen.getByText(/without choosing or reconnecting the workspace again/)).toBeTruthy();
    expect(screen.queryByText("First-run setup")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Set up Pivan in a few safe steps" })).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Workspace setup options" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose folder…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Recheck selected folder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use this workspace" })).toBeNull();
    expect(screen.queryByText("Clone workspace")).toBeNull();
    expect(screen.queryByText("Create new workspace")).toBeNull();
    await waitFor(() => expect(onStartupReady).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("No folder selected yet")).toBeNull();
    expect(mockValidateWorkspaceRoot).not.toHaveBeenCalled();
  });

  it("keeps readiness blockers visible without selection controls for a remembered workspace", async () => {
    const onContinueAnyway = vi.fn();
    mockGetSetupState.mockResolvedValue(selectedWorkspaceSetupState);
    mockRunPrerequisiteChecks.mockResolvedValue({
      ...readyPrerequisiteReport,
      checks: readyPrerequisiteReport.checks.map((check) =>
        check.id === "harness-validation" ? { ...check, status: "failed" } : check,
      ),
    });

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} onContinueAnyway={onContinueAnyway} />);

    expect(await screen.findByLabelText("Startup blockers")).toBeTruthy();
    expect(screen.getByText("Startup blocker: Harness validation")).toBeTruthy();
    expect(screen.getByLabelText("Remembered workspace folder")).toHaveTextContent("/workspace");
    expect(screen.queryByText("First-run setup")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Set up Pivan in a few safe steps" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use this workspace" })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue anyway for this launch" })).toBeTruthy();
  });

  it("renders invalid workspace markers and keeps connect disabled", async () => {
    mockValidateWorkspaceRoot.mockResolvedValue({
      path: "/not-a-workspace",
      valid: false,
      markers: [
        {
          label: "AGENTS.md",
          path: "/not-a-workspace/AGENTS.md",
          kind: "file",
          exists: false,
        },
        {
          label: "epics/",
          path: "/not-a-workspace/epics",
          kind: "directory",
          exists: false,
        },
      ],
      errors: ["Missing file AGENTS.md", "Missing directory epics/"],
    });

    mockPickWorkspaceRoot.mockResolvedValue("/not-a-workspace");

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Choose folder…" }));

    await screen.findByText("This folder is not a compatible Pivan workspace yet.");
    expect(screen.getByText("AGENTS.md")).toBeTruthy();
    expect(screen.getByText("epics/")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use this workspace" })).toBeDisabled();
    expect(mockSelectWorkspaceRoot).not.toHaveBeenCalled();
    expect(mockRunPrerequisiteChecks).toHaveBeenCalledTimes(1);
  });

  it("renders Workspace, Prerequisites, and Pi readiness in one DOM sequence", async () => {
    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    const workspace = await screen.findByRole("heading", { name: "Connect your Pivan workspace" });
    const prerequisites = screen.getByLabelText("Prerequisite checks");
    const piReadiness = screen.getByLabelText("Pi readiness status");

    expect(
      workspace.compareDocumentPosition(prerequisites) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      prerequisites.compareDocumentPosition(piReadiness) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("renders required prerequisite failures separately from warnings", async () => {
    mockRunPrerequisiteChecks.mockResolvedValue({
      checks: [
        {
          id: "github-access",
          title: "GitHub access",
          severity: "required",
          status: "failed",
          explanation: "SSH or HTTPS/GitHub CLI auth is required.",
          command: "ssh -T git@github.com or gh auth status --hostname github.com",
          outputSummary: "GitHub SSH: failed; GitHub CLI HTTPS auth: warning",
          remediationCommand: "gh auth login",
          docsUrl: "https://example.com/setup",
          retryable: true,
        },
        {
          id: "github-ssh",
          title: "GitHub SSH",
          severity: "warning",
          status: "failed",
          explanation: "GitHub SSH is not ready.",
          command: "ssh -T git@github.com",
          outputSummary: "Permission denied (publickey).",
          remediationCommand: "ssh-keygen -t ed25519 -C dev@example.com",
          docsUrl: "https://example.com/ssh",
          retryable: true,
        },
        {
          id: "gh-auth",
          title: "GitHub CLI",
          severity: "warning",
          status: "warning",
          explanation: "gh auth is optional until PR work.",
          command: "gh auth status",
          outputSummary: "not logged in",
          remediationCommand: "gh auth login",
          docsUrl: "https://example.com/gh",
          retryable: true,
        },
      ],
      setupLog: ["GitHub SSH: failed via `ssh -T git@github.com`"],
    });

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    expect(
      await screen.findByText("1 required check need action before Pivan can run reliably."),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Required" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Warnings" })).toBeTruthy();
    expect(screen.getByText("GitHub SSH")).toBeTruthy();
    expect(screen.getByText("GitHub CLI")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry checks" }));
    await waitFor(() => expect(mockRunPrerequisiteChecks).toHaveBeenCalledTimes(2));
  });

  it("leads with friendly SSH guidance and keeps raw output collapsed; surfaces keychain guidance", async () => {
    mockRunPrerequisiteChecks.mockResolvedValue({
      checks: [
        {
          id: "github-ssh",
          title: "GitHub SSH",
          severity: "warning",
          status: "failed",
          explanation:
            'GitHub answered, but your SSH key is not authorized for GitHub yet ("Permission denied (publickey)").',
          command:
            "ssh -T -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null git@github.com",
          outputSummary: "git@github.com: Permission denied (publickey).",
          remediationCommand:
            "pbcopy < ~/.ssh/id_ed25519.pub  # then add it at https://github.com/settings/ssh/new",
          docsUrl: "https://docs.github.com/ssh",
          retryable: true,
        },
        {
          id: "github-keychain",
          title: "GitHub keychain access",
          severity: "warning",
          status: "passed",
          explanation:
            'macOS may ask: "git-credential-osxkeychain wants to use your confidential information stored in github.com". This is expected and safe — choose "Always Allow".',
          command: "git config --get credential.helper",
          outputSummary: "credential.helper: osxkeychain",
          remediationCommand: null,
          docsUrl: "https://docs.github.com/keychain",
          retryable: true,
        },
      ],
      setupLog: ["GitHub SSH: failed via `ssh -T git@github.com`"],
    });

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    // Friendly explanation leads on the card.
    expect(
      await screen.findAllByText(/your SSH key is not authorized for GitHub yet/),
    ).toHaveLength(2);
    // Raw command output stays behind a collapsed disclosure (not open by default).
    const sshOutput = screen.getByText("git@github.com: Permission denied (publickey).");
    const details = sshOutput.closest("details");
    expect(details).not.toBeNull();
    expect((details as HTMLDetailsElement).open).toBe(false);
    expect(screen.getByText("Raw command output")).toBeTruthy();
    // Keychain guidance card is present with its docs route.
    expect(screen.getByText("GitHub keychain access")).toBeTruthy();
    expect(screen.getByText(/git-credential-osxkeychain wants to use/)).toBeTruthy();
  });

  it("routes missing software to the unified installer docs", async () => {
    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    expect(await screen.findByText("Install Pivan.pkg")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open installer docs" }));
    expect(mockOpenUrl).toHaveBeenCalledWith(
      "https://github.com/codexa-bh/pivan#new-machine-install-with-pivan-workspace",
    );
  });

  it("renders prerequisite warning cards with copy and docs actions", async () => {
    installClipboardMock();
    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    await screen.findByText("GitHub CLI");
    fireEvent.click(screen.getByRole("button", { name: "Copy fix" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("gh auth login");
    fireEvent.click(screen.getAllByRole("button", { name: "Copy gh auth setup-git" })[0]);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("gh auth setup-git");
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Run gh setup-git" })[0]);
    await waitFor(() => expect(mockRunGithubAuthSetupGit).toHaveBeenCalledWith(true));
    expect(await screen.findByText("configured git credential helper")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Open docs" })[0]);
    expect(mockOpenUrl).toHaveBeenCalledWith("https://example.com/docs");
  });

  it("requires clone review before the confirmed git clone action is enabled", async () => {
    const onWorkspaceReady = vi.fn();
    mockPrepareWorkspaceClone.mockResolvedValue({
      remote: setupState.cloneRemote,
      targetPath: setupState.recommendedPath,
      parentPath: "/Users/dev/IdeaProjects",
      command: setupState.cloneCommand,
      canClone: true,
      targetExists: false,
      errors: [],
    });
    mockCloneWorkspace.mockResolvedValue({
      targetPath: setupState.recommendedPath,
      selected: true,
      validation: { path: setupState.recommendedPath, valid: true, markers: [], errors: [] },
      workspace: { root: setupState.recommendedPath, epics: [], repos: [] },
    });

    mockPickDirectory.mockResolvedValue("/Users/dev/IdeaProjects");

    render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);

    fireEvent.click(await screen.findByRole("button", { name: "Clone workspace" }));
    const cloneButton = screen.getByRole("button", { name: "Confirm and run git clone" });
    expect(cloneButton).toBeDisabled();
    expect(screen.getByLabelText("Clone target path")).toHaveValue(setupState.recommendedPath);
    expect(screen.getByLabelText("Clone command preview")).toHaveTextContent(
      "git clone git@github.com:OWNER/pivan-workspace.git /Users/dev/IdeaProjects/pivan-workspace",
    );

    fireEvent.click(screen.getByRole("button", { name: "Choose parent folder…" }));
    await screen.findByText(
      "Review the command below, then confirm only if this target path is correct.",
    );
    expect(mockPickDirectory).toHaveBeenCalledWith(
      "Choose destination folder for repository clone",
    );
    expect(mockPrepareWorkspaceClone).toHaveBeenCalledWith(
      setupState.recommendedPath,
      setupState.cloneRemote,
    );
    expect(cloneButton).not.toBeDisabled();

    fireEvent.click(cloneButton);
    await waitFor(() =>
      expect(mockCloneWorkspace).toHaveBeenCalledWith(
        setupState.recommendedPath,
        true,
        setupState.cloneRemote,
      ),
    );
    expect(onWorkspaceReady).toHaveBeenCalledTimes(1);
  });

  it("derives an editable target for an arbitrary remote and rebuilds review", async () => {
    const remote = "https://gitlab.example/acme/operator-space.git";
    const target = "/Users/dev/IdeaProjects/operator-space-custom";
    mockPrepareWorkspaceClone.mockImplementation((targetPath: string, cloneRemote: string) =>
      Promise.resolve({
        remote: cloneRemote,
        targetPath,
        parentPath: "/Users/dev/IdeaProjects",
        command: ["git", "clone", cloneRemote, targetPath],
        canClone: true,
        targetExists: false,
        errors: [],
      }),
    );

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clone workspace" }));

    fireEvent.change(screen.getByLabelText("Git clone remote"), { target: { value: remote } });
    expect(screen.getByLabelText("Clone target path")).toHaveValue(
      "/Users/dev/IdeaProjects/operator-space",
    );
    fireEvent.change(screen.getByLabelText("Clone target path"), { target: { value: target } });
    expect(screen.getByRole("button", { name: "Confirm and run git clone" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Recheck clone command" }));
    await waitFor(() => expect(mockPrepareWorkspaceClone).toHaveBeenCalledWith(target, remote));
    expect(screen.getByLabelText("Clone command preview")).toHaveTextContent(
      `git clone ${remote} ${target}`,
    );
    expect(screen.getByRole("button", { name: "Confirm and run git clone" })).not.toBeDisabled();
  });

  it("shows marker details and retained path for an incompatible cloned repository", async () => {
    const retainedPath = "/Users/dev/IdeaProjects/incompatible";
    mockPrepareWorkspaceClone.mockResolvedValue({
      remote: setupState.cloneRemote,
      targetPath: retainedPath,
      parentPath: "/Users/dev/IdeaProjects",
      command: ["git", "clone", setupState.cloneRemote, retainedPath],
      canClone: true,
      targetExists: false,
      errors: [],
    });
    mockCloneWorkspace.mockResolvedValue({
      targetPath: retainedPath,
      selected: false,
      validation: {
        path: retainedPath,
        valid: false,
        markers: [
          { label: "AGENTS.md", path: `${retainedPath}/AGENTS.md`, kind: "file", exists: false },
        ],
        errors: ["Missing file AGENTS.md"],
      },
      workspace: null,
    });

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clone workspace" }));
    fireEvent.change(screen.getByLabelText("Clone target path"), {
      target: { value: retainedPath },
    });
    fireEvent.click(screen.getByRole("button", { name: "Recheck clone command" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm and run git clone" })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm and run git clone" }));

    expect(await screen.findByLabelText("Cloned workspace compatibility")).toHaveTextContent(
      retainedPath,
    );
    expect(screen.getByLabelText("Cloned workspace compatibility")).toHaveTextContent(
      "Missing file AGENTS.md",
    );
  });

  it("creates a new workspace only after scaffold review passes", async () => {
    const onWorkspaceReady = vi.fn();
    mockPrepareWorkspaceScaffold.mockResolvedValue({
      targetPath: setupState.recommendedPath,
      parentPath: "/Users/dev/IdeaProjects",
      canCreate: true,
      targetExists: false,
      targetEmpty: false,
      fileCount: 52,
      directoryCount: 20,
      entries: [{ path: "AGENTS.md", kind: "file" }],
      errors: [],
    });
    mockCreateWorkspaceScaffold.mockResolvedValue({
      root: setupState.recommendedPath,
      epics: [],
      repos: [],
    });
    mockPickDirectory.mockResolvedValue("/Users/dev/IdeaProjects");

    render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);

    fireEvent.click(await screen.findByRole("button", { name: "Create new workspace" }));

    fireEvent.click(screen.getByRole("button", { name: "Choose destination…" }));
    await screen.findByText(
      "Review the scaffold summary, then confirm only if this empty destination is correct.",
    );
    expect(mockPickDirectory).toHaveBeenCalledWith(
      "Choose destination folder for new Pivan workspace",
    );
    expect(screen.getByLabelText("Scaffold summary")).toHaveTextContent("52 files and 20 folders");

    fireEvent.click(screen.getByRole("button", { name: "Create and use workspace" }));
    await waitFor(() =>
      expect(mockCreateWorkspaceScaffold).toHaveBeenCalledWith(setupState.recommendedPath, true),
    );
    expect(onWorkspaceReady).toHaveBeenCalledTimes(1);
  });

  it("leaves selection unchanged on cancelled picking and invalidates an edited review before mutation", async () => {
    mockPrepareWorkspaceClone.mockImplementation(async (targetPath: string, remote: string) => ({
      remote,
      targetPath,
      parentPath: "/fixture",
      command: ["git", "clone", remote, targetPath],
      canClone: true,
      targetExists: false,
      errors: [],
    }));
    const onWorkspaceReady = vi.fn();
    render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Choose folder…" })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await screen.findByText("Choose a folder to validate an existing Pivan workspace.");
    expect(screen.getByLabelText("Selected workspace folder")).toHaveTextContent(
      "No folder selected yet",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clone workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "Recheck clone command" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm and run git clone" })).not.toBeDisabled(),
    );
    fireEvent.change(screen.getByLabelText("Clone target path"), {
      target: { value: "/fixture/changed" },
    });
    expect(screen.getByRole("button", { name: "Confirm and run git clone" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Select existing" }));
    expect(screen.getByLabelText("Selected workspace folder")).toHaveTextContent(
      "No folder selected yet",
    );
    expect(mockSelectWorkspaceRoot).not.toHaveBeenCalled();
    expect(mockCloneWorkspace).not.toHaveBeenCalled();
    expect(onWorkspaceReady).not.toHaveBeenCalled();
  });

  it("shows confirmation failure without success or setup refresh", async () => {
    mockPrepareWorkspaceClone.mockResolvedValue({
      remote: setupState.cloneRemote,
      targetPath: setupState.recommendedPath,
      parentPath: "/fixture",
      command: setupState.cloneCommand,
      canClone: true,
      targetExists: false,
      errors: [],
    });
    mockCloneWorkspace.mockRejectedValueOnce(new Error("native clone refused"));
    const onWorkspaceReady = vi.fn();
    render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clone workspace" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Recheck clone command" })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Recheck clone command" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm and run git clone" })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm and run git clone" }));
    await screen.findByText(/native clone refused/);
    expect(onWorkspaceReady).not.toHaveBeenCalled();
    expect(mockGetSetupState).toHaveBeenCalledTimes(1);
  });

  // T1000 operator-approved corrections to the reproduced pre-extraction outcomes.
  it("rejects a late initial scaffold review after a newer destination plan", async () => {
    const initialPlan = {
      targetPath: setupState.recommendedPath,
      parentPath: "/Users/dev/IdeaProjects",
      canCreate: true,
      targetExists: false,
      targetEmpty: false,
      fileCount: 52,
      directoryCount: 20,
      entries: [{ path: "AGENTS.md", kind: "file" }],
      errors: [],
    };
    let finishInitialReview!: (plan: typeof initialPlan) => void;
    mockPrepareWorkspaceScaffold
      .mockImplementationOnce(
        () =>
          new Promise<typeof initialPlan>((resolve) => {
            finishInitialReview = resolve;
          }),
      )
      .mockResolvedValueOnce({ ...initialPlan, targetPath: "/new-parent/pivan-workspace" });
    mockPickDirectory.mockResolvedValue("/new-parent");
    mockCreateWorkspaceScaffold.mockResolvedValue(selectedWorkspaceSummary);
    const onWorkspaceReady = vi.fn();
    render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);

    fireEvent.click(await screen.findByRole("button", { name: "Create new workspace" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Choose destination…" })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Choose destination…" }));
    await screen.findByText(
      "Review the scaffold summary, then confirm only if this empty destination is correct.",
    );
    expect(screen.getByLabelText("Scaffold target folder")).toHaveTextContent(
      "/new-parent/pivan-workspace",
    );
    expect(mockPrepareWorkspaceScaffold).toHaveBeenLastCalledWith("/new-parent/pivan-workspace");
    expect(mockCreateWorkspaceScaffold).not.toHaveBeenCalled();

    await act(async () => finishInitialReview(initialPlan));
    // Both the displayed destination and confirmed plan retain the newer review.
    expect(screen.getByLabelText("Scaffold target folder")).toHaveTextContent(
      "/new-parent/pivan-workspace",
    );
    fireEvent.click(screen.getByRole("button", { name: "Create and use workspace" }));
    await waitFor(() =>
      expect(mockCreateWorkspaceScaffold).toHaveBeenCalledWith("/new-parent/pivan-workspace", true),
    );
    await waitFor(() => expect(onWorkspaceReady).toHaveBeenCalledWith(selectedWorkspaceSummary));
  });

  it("suppresses confirmed clone follow-ups after wizard disposal without cancelling native work", async () => {
    mockPrepareWorkspaceClone.mockResolvedValue({
      remote: setupState.cloneRemote,
      targetPath: setupState.recommendedPath,
      parentPath: "/Users/dev/IdeaProjects",
      command: setupState.cloneCommand,
      canClone: true,
      targetExists: false,
      errors: [],
    });
    const result = {
      targetPath: setupState.recommendedPath,
      selected: true,
      validation: selectedWorkspaceSetupState.validation,
      workspace: selectedWorkspaceSummary,
    };
    let finishClone!: (value: typeof result) => void;
    mockCloneWorkspace.mockImplementationOnce(
      () =>
        new Promise<typeof result>((resolve) => {
          finishClone = resolve;
        }),
    );
    const onWorkspaceReady = vi.fn();
    const view = render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clone workspace" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Recheck clone command" })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Recheck clone command" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm and run git clone" })).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm and run git clone" }));
    await waitFor(() => expect(mockCloneWorkspace).toHaveBeenCalledTimes(1));
    view.unmount();
    expect(onWorkspaceReady).not.toHaveBeenCalled();
    expect(mockGetSetupState).toHaveBeenCalledTimes(1);

    await act(async () => finishClone(result));
    expect(mockGetSetupState).toHaveBeenCalledTimes(1);
    expect(onWorkspaceReady).not.toHaveBeenCalled();
  });

  it("keeps clone confirmation disabled when the reviewed target has errors", async () => {
    mockPrepareWorkspaceClone.mockResolvedValue({
      remote: setupState.cloneRemote,
      targetPath: "/tmp/pivan-workspace",
      parentPath: "/tmp",
      command: ["git", "clone", setupState.cloneRemote, "/tmp/pivan-workspace"],
      canClone: false,
      targetExists: true,
      errors: ["Target path already exists; select it instead of cloning."],
    });

    mockPickDirectory.mockResolvedValue("/tmp");

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Clone workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose parent folder…" }));

    await screen.findByText("Clone target needs attention before git clone can run.");
    expect(
      screen.getByText("Target path already exists; select it instead of cloning."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm and run git clone" })).toBeDisabled();
    expect(mockCloneWorkspace).not.toHaveBeenCalled();
  });

  it("keeps managed Python failure visible after continue-anyway and recovers on retry", async () => {
    mockGetSetupState.mockResolvedValue(selectedWorkspaceSetupState);
    const managed = {
      id: "python3",
      title: "Pivan-managed Python",
      severity: "required",
      status: "failed",
      explanation:
        "Python 3.12 is required at /Library/Pivan/python/bin/python3 for Pi RPC source-repository/worktree context. Repair or reinstall using Install Pivan.pkg, then choose Retry checks. An app-only rebuild does not install this runtime.",
      command: "/Library/Pivan/python/bin/python3 --version",
      outputSummary: "failed to start command: No such file or directory",
      remediationCommand: null,
      docsUrl: "https://github.com/codexa-bh/pivan#new-machine-install-with-pivan-workspace",
      retryable: true,
    };
    mockRunPrerequisiteChecks.mockResolvedValue({
      ...readyPrerequisiteReport,
      checks: [
        ...readyPrerequisiteReport.checks.filter((check) => check.id !== "python3"),
        managed,
      ],
    });
    const onContinueAnyway = vi.fn();
    const view = render(
      <WorkspaceSetupWizard onWorkspaceReady={vi.fn()} onContinueAnyway={onContinueAnyway} />,
    );
    await screen.findByText("Startup blocker: Pivan-managed Python");
    const card = screen.getByRole("heading", { name: "Pivan-managed Python" }).closest("article")!;
    expect(card).toHaveTextContent("Install Pivan.pkg");
    expect(card).toHaveTextContent("/Library/Pivan/python/bin/python3");
    expect(within(card).queryByRole("button", { name: "Copy fix" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Open docs" }));
    expect(mockOpenUrl).toHaveBeenCalledWith(managed.docsUrl);
    fireEvent.click(screen.getByRole("button", { name: "Continue anyway for this launch" }));
    expect(onContinueAnyway).toHaveBeenCalledTimes(1);
    view.rerender(
      <WorkspaceSetupWizard
        onWorkspaceReady={vi.fn()}
        onContinueAnyway={onContinueAnyway}
        continuedAnyway
      />,
    );
    expect(screen.getByText(/Failed checks remain visible and retryable/)).toBeTruthy();
    expect(screen.getByText("Startup blocker: Pivan-managed Python")).toBeTruthy();
    mockRunPrerequisiteChecks.mockResolvedValue({
      ...readyPrerequisiteReport,
      checks: [
        ...readyPrerequisiteReport.checks.filter((check) => check.id !== "python3"),
        { ...managed, status: "passed", explanation: "Pivan-managed Python 3.12 is available." },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry checks" }));
    await screen.findByText("All strict startup checks passed.");
    expect(screen.queryByText("Startup blocker: Pivan-managed Python")).toBeNull();
    expect(mockRunGithubAuthSetupGit).not.toHaveBeenCalled();
  });

  it("blocks workspace actions until required GitHub and Python prerequisites pass", async () => {
    mockRunPrerequisiteChecks.mockResolvedValue({
      checks: [
        {
          id: "git",
          title: "Git",
          severity: "required",
          status: "passed",
          explanation: "Git is available.",
          command: "git --version",
          outputSummary: "git version 2.0",
          remediationCommand: null,
          docsUrl: null,
          retryable: true,
        },
        {
          id: "github-access",
          title: "GitHub access",
          severity: "required",
          status: "failed",
          explanation: "GitHub auth is missing.",
          command: "gh auth status",
          outputSummary: "not logged in",
          remediationCommand: "gh auth login && gh auth setup-git",
          docsUrl: null,
          retryable: true,
        },
        {
          id: "python3",
          title: "Python 3",
          severity: "required",
          status: "failed",
          explanation: "Python 3.8.2 is too old.",
          command: "python3 --version",
          outputSummary: "Python 3.8.2",
          remediationCommand: "brew install python",
          docsUrl: null,
          retryable: true,
        },
      ],
      setupLog: [],
    });

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    expect(await screen.findByLabelText("Workspace action gate")).toHaveTextContent(
      "GitHub access: failed; Python 3: failed",
    );
    expect(screen.getByRole("button", { name: "Choose folder…" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Clone workspace" }));
    expect(screen.getByRole("button", { name: "Choose parent folder…" })).toBeDisabled();
    expect(screen.getByLabelText("Git clone remote")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Confirm and run git clone" })).toBeDisabled();
  });

  it("opens the existing Pi login dialog from the setup Pi readiness CTA and refreshes afterward", async () => {
    mockRunPiReadinessCheck.mockResolvedValue({
      ...readyPiReport,
      status: "no-model",
      summary: "Pi RPC works, but no model catalog entries are visible yet.",
      modelCount: 0,
      checks: [
        {
          id: "pi-models",
          title: "Model catalog",
          severity: "required",
          status: "failed",
          explanation: "No models are configured.",
          command: "get_available_models",
          outputSummary: "0 available model(s)",
          remediationCommand: "pi",
          docsUrl: null,
          retryable: true,
        },
      ],
    });

    render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Open Pi login" }));
    expect(screen.getByRole("dialog", { name: "Pi login dialog" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close Pi login" }));
    await waitFor(() => expect(mockRunPiReadinessCheck).toHaveBeenCalledTimes(2));
  });
});
