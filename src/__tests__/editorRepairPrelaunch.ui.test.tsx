import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
describe.each(["harnessSyncRepairDialog", "localCheckRepairDialog"] as const)(
  "%s confirmation forwarding",
  (name) => {
    function setup() {
      vi.mocked(buildWorkspaceHarnessSyncRepairPrompt).mockResolvedValue("repair prompt");
      vi.mocked(buildWorkspaceLocalHarnessCheckRepairPrompt).mockResolvedValue("repair prompt");
      const openPiSession = vi.fn(() => "destination");
      const hook = renderHookWithProviders(() =>
        useEditorPiSessionLaunchActions({
          workspaceRoot: "/ws",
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
      hook.store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
      return { ...hook, openPiSession };
    }
    it("keeps the confirmation open and landing unchanged when prompt construction fails", async () => {
      const { result, openPiSession, store } = setup();
      const builder =
        name === "harnessSyncRepairDialog"
          ? buildWorkspaceHarnessSyncRepairPrompt
          : buildWorkspaceLocalHarnessCheckRepairPrompt;
      const failure = new Error("Prompt unavailable");
      vi.mocked(builder).mockRejectedValueOnce(failure);
      act(() => result.current[name].request());
      const landing = store.getState();
      await act(async () => {
        await expect(result.current[name].start()).rejects.toBe(failure);
      });
      expect(result.current[name].open).toBe(true);
      expect(openPiSession).not.toHaveBeenCalled();
      expect(store.getState()).toEqual(landing);
    });

    it.each([undefined, { model: { provider: "fixture", id: "repair" }, thinkingLevel: "high" }])(
      "forwards only confirmed choices %j",
      async (overrides) => {
        const { result, openPiSession } = setup();
        act(() => result.current[name].request());
        expect(openPiSession).not.toHaveBeenCalled();
        await act(async () => result.current[name].start(overrides));
        const label =
          name === "harnessSyncRepairDialog" ? "Harness sync repair" : "Local Check repair";
        expect(openPiSession).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            overrides,
            initialPrompt: "repair prompt",
            label,
            sessionName: label,
            showCockpit: true,
          }),
        );
        expect(result.current[name].open).toBe(false);
      },
    );
    it.each(["cancel", "unmount", "workspace"] as const)(
      "suppresses late prompt completion after %s",
      async (change) => {
        const { result, openPiSession, unmount, store } = setup();
        let resolve!: (text: string) => void;
        const prompt = new Promise<string>((done) => {
          resolve = done;
        });
        vi.mocked(
          name === "harnessSyncRepairDialog"
            ? buildWorkspaceHarnessSyncRepairPrompt
            : buildWorkspaceLocalHarnessCheckRepairPrompt,
        ).mockReturnValue(prompt);
        act(() => result.current[name].request());
        let started!: Promise<void>;
        act(() => {
          started = result.current[name].start();
        });
        if (change === "cancel") act(() => result.current[name].cancel());
        if (change === "unmount") unmount();
        if (change === "workspace")
          act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" }))));
        await act(async () => {
          resolve("late repair prompt");
          await started.catch((error: Error) => {
            if (change !== "workspace") throw error;
            expect(error.message).toContain("workspace changed");
          });
        });
        expect(openPiSession).not.toHaveBeenCalled();
      },
    );
  },
);
