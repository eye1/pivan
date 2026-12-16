import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { setupNative } from "../features/onboarding/adapters/setupNative";
import { WorkspaceSetupWizard } from "../features/onboarding/ui/WorkspaceSetupWizard";
import { makeWorkspaceSummary } from "./factories/workspace";
import {
  makePiReadiness,
  makeScaffoldReviewPlan,
  makeSetupState,
  makeSetupValidation,
} from "./factories/workspaceSetup";

vi.mock("../features/onboarding/adapters/setupNative", () => ({
  setupNative: {
    getWorkspaceSetupState: vi.fn(),
    pickWorkspaceRoot: vi.fn(),
    validateWorkspaceRoot: vi.fn(),
    selectWorkspaceRoot: vi.fn(),
    prepareWorkspaceScaffold: vi.fn(),
    runPrerequisiteChecks: vi.fn(),
    runPiReadinessCheck: vi.fn(),
  },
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

const native = vi.mocked(setupNative);
const validation = makeSetupValidation();
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.resetAllMocks();
  native.getWorkspaceSetupState.mockResolvedValue(makeSetupState());
  native.prepareWorkspaceScaffold.mockResolvedValue(makeScaffoldReviewPlan());
  native.runPrerequisiteChecks.mockResolvedValue({ checks: [], setupLog: [] });
  native.runPiReadinessCheck.mockResolvedValue(makePiReadiness());
});

it("validates and connects from the live wizard, refreshing the startup blocker after StrictMode remount", async () => {
  const summary = makeWorkspaceSummary({ root: validation.path });
  const onWorkspaceReady = vi.fn();
  const onStartupReady = vi.fn();
  native.pickWorkspaceRoot.mockResolvedValue(validation.path);
  native.validateWorkspaceRoot.mockResolvedValue(validation);
  native.selectWorkspaceRoot.mockImplementation(async () => {
    native.getWorkspaceSetupState.mockResolvedValue(
      makeSetupState({ hasWorkspace: true, workspaceRoot: validation.path, validation }),
    );
    return summary;
  });
  render(
    <StrictMode>
      <WorkspaceSetupWizard onWorkspaceReady={onWorkspaceReady} onStartupReady={onStartupReady} />
    </StrictMode>,
  );

  await waitFor(() => expect(button("Choose folder…")).toBeEnabled());
  expect(screen.getByText("Startup blocker: Workspace")).toBeVisible();
  expect(screen.getByLabelText("Selected workspace folder")).toHaveTextContent(
    "No folder selected yet",
  );
  expect(button("Use this workspace")).toBeDisabled();
  fireEvent.click(button("Choose folder…"));
  await waitFor(() => expect(button("Use this workspace")).toBeEnabled());
  expect(native.validateWorkspaceRoot).toHaveBeenCalledWith(validation.path);
  expect(native.runPrerequisiteChecks).toHaveBeenLastCalledWith(validation.path);
  expect(screen.getByLabelText("Selected workspace folder")).toHaveTextContent(validation.path);

  fireEvent.click(button("Use this workspace"));
  expect(await screen.findByText("All strict startup checks passed.")).toBeVisible();
  expect(screen.queryByLabelText("Startup blockers")).not.toBeInTheDocument();
  expect(native.selectWorkspaceRoot).toHaveBeenCalledExactlyOnceWith(validation.path);
  expect(onWorkspaceReady).toHaveBeenCalledExactlyOnceWith(summary);
  await waitFor(() => expect(onStartupReady).toHaveBeenCalledTimes(1));
});

it("opens Pi login from the live readiness CTA and rechecks when it closes", async () => {
  native.runPiReadinessCheck.mockResolvedValueOnce(
    makePiReadiness({ status: "no-model", modelCount: 0, selectedModel: null }),
  );
  render(<WorkspaceSetupWizard onWorkspaceReady={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Open Pi login" }));
  expect(screen.getByRole("dialog", { name: "Pi login dialog" })).toBeVisible();
  fireEvent.click(button("Close Pi login"));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Open Pi login" })).not.toBeInTheDocument(),
  );
  expect(native.runPiReadinessCheck).toHaveBeenCalledTimes(2);
});
