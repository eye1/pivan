import { act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useEditorPiSessionLaunchActions } from "../features/session-launch/hooks/useEditorPiSessionLaunchActions";
import { buildWorkspaceHarnessSyncRepairPrompt } from "../features/session-launch/prompts/harnessSyncRepairPrompt";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../features/monitoring/prompts/localHarnessCheckRepairPrompt";
import { renderHookWithProviders, makeWorkspaceSummary } from "./test-utils";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";

vi.mock("../features/session-launch/prompts/harnessSyncRepairPrompt", () => ({
  buildWorkspaceHarnessSyncRepairPrompt: vi.fn(),
}));
vi.mock("../features/monitoring/prompts/localHarnessCheckRepairPrompt", () => ({
  buildWorkspaceLocalHarnessCheckRepairPrompt: vi.fn(),
}));
afterEach(() => vi.resetAllMocks());

const workspaceRoot = "/ws";
function setup() {
  const openPiSession = vi.fn(() => "destination");
  const hook = renderHookWithProviders(() =>
    useEditorPiSessionLaunchActions({
      workspaceRoot,
      allReposGitStatus: null,
      harnessDivergenceIndicator: { visible: false },
      workspaceCiMonitorRecord: null,
      ciMonitorInFlight: false,
      ciMonitorLastSweepAt: null,
      ciMonitorLastError: null,
      hideKanbanBoard: vi.fn(),
      openPiSession,
      tabs: [],
    }),
  );
  hook.store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: workspaceRoot })));
  return { ...hook, openPiSession };
}

it.each([
  {
    name: "harnessSyncRepairDialog",
    builder: buildWorkspaceHarnessSyncRepairPrompt,
    label: "Harness sync repair",
  },
  {
    name: "localCheckRepairDialog",
    builder: buildWorkspaceLocalHarnessCheckRepairPrompt,
    label: "Local Check repair",
  },
] as const)(
  "binds $name to its prompt and keeps the dialog open until a successful confirmation",
  async ({ name, builder, label }) => {
    const { result, openPiSession } = setup();
    vi.mocked(builder)
      .mockRejectedValueOnce(new Error("Prompt unavailable"))
      .mockResolvedValueOnce("repair prompt");
    act(() => result.current[name].request());
    expect(result.current[name].open).toBe(true);
    await act(async () => {
      await expect(result.current[name].start()).rejects.toThrow("Prompt unavailable");
    });
    expect(result.current[name].open).toBe(true);
    expect(openPiSession).not.toHaveBeenCalled();
    await act(() => result.current[name].start());
    expect(vi.mocked(builder)).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceRoot }));
    expect(openPiSession).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ label, initialPrompt: "repair prompt" }),
    );
    expect(result.current[name].open).toBe(false);
  },
);

it("binds a cancellation to the live generation rather than the old dialog snapshot", async () => {
  const { result, openPiSession } = setup();
  let finish!: (prompt: string) => void;
  vi.mocked(buildWorkspaceHarnessSyncRepairPrompt).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const dialog = () => result.current.harnessSyncRepairDialog;
  act(() => dialog().request());
  const pending = dialog().start();
  act(() => dialog().cancel());
  await act(async () => {
    finish("obsolete prompt");
    await pending;
  });
  expect(dialog().open).toBe(false);
  expect(openPiSession).not.toHaveBeenCalled();
});
