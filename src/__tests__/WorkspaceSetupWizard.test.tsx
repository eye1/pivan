import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { WorkspaceSetupWizard } from "../components/WorkspaceSetupWizard";

const {
  mockGetSetupState,
  mockValidateWorkspaceRoot,
  mockSelectWorkspaceRoot,
  mockPrepareWorkspaceClone,
  mockCloneWorkspace,
} = vi.hoisted(() => ({
  mockGetSetupState: vi.fn(),
  mockValidateWorkspaceRoot: vi.fn(),
  mockSelectWorkspaceRoot: vi.fn(),
  mockPrepareWorkspaceClone: vi.fn(),
  mockCloneWorkspace: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  getWorkspaceSetupState: () => mockGetSetupState(),
  validateWorkspaceRoot: (path: string) => mockValidateWorkspaceRoot(path),
  selectWorkspaceRoot: (path: string) => mockSelectWorkspaceRoot(path),
  prepareWorkspaceClone: (targetPath?: string, remote?: string) =>
    mockPrepareWorkspaceClone(targetPath, remote),
  cloneWorkspace: (targetPath: string, confirmed: boolean, remote?: string) =>
    mockCloneWorkspace(targetPath, confirmed, remote),
}));

const setupState = {
  hasWorkspace: false,
  workspaceRoot: null,
  validation: null,
  recommendedPath: "/Users/dev/IdeaProjects/km-repo-tasks",
  cloneRemote: "git@github.com:spletnik/km-repo-tasks.git",
  cloneCommand: [
    "git",
    "clone",
    "git@github.com:spletnik/km-repo-tasks.git",
    "/Users/dev/IdeaProjects/km-repo-tasks",
  ],
};

describe("WorkspaceSetupWizard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSetupState.mockResolvedValue(setupState);
  });

  it("validates and connects an existing workspace only after markers pass", async () => {
    const onWorkspaceReady = vi.fn();
    mockValidateWorkspaceRoot.mockResolvedValue({
      path: "/workspace",
      valid: true,
      markers: [{ label: "CLAUDE.md", path: "/workspace/CLAUDE.md", kind: "file", exists: true }],
      errors: [],
    });
    mockSelectWorkspaceRoot.mockResolvedValue({ root: "/workspace", epics: [], repos: [] });

    render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);

    fireEvent.change(await screen.findByLabelText(/Existing/), { target: { value: "/workspace" } });
    expect(screen.getByRole("button", { name: "Use this workspace" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Validate folder" }));
    await screen.findByText("Workspace markers look good. You can connect this folder.");

    fireEvent.click(screen.getByRole("button", { name: "Use this workspace" }));
    await waitFor(() => expect(mockSelectWorkspaceRoot).toHaveBeenCalledWith("/workspace"));
    expect(onWorkspaceReady).toHaveBeenCalledTimes(1);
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
      root: setupState.recommendedPath,
      epics: [],
      repos: [],
    });

    render(<WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} />);

    fireEvent.click(await screen.findByRole("button", { name: "Clone workspace" }));
    const cloneButton = screen.getByRole("button", { name: "Confirm and run git clone" });
    expect(cloneButton).toBeDisabled();
    expect(screen.getByLabelText("Clone command preview")).toHaveTextContent(
      "git clone git@github.com:spletnik/km-repo-tasks.git /Users/dev/IdeaProjects/km-repo-tasks",
    );

    fireEvent.click(screen.getByRole("button", { name: "Review clone command" }));
    await screen.findByText(
      "Review the command below, then confirm only if this target path is correct.",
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
});
