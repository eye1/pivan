import { createRef, useState } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { Sidebar } from "../surfaces/Sidebar";
import { allReposGitStatusRefreshed } from "../features/git/state/gitSlice";
import { renderWithProviders, installResizeObserverMock } from "./test-utils";
import { createTestStore } from "./factories/store";
import {
  makeTaskSummary,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
} from "./factories/index";
import { resourceCheckout, resourceGit, resourceRepo } from "./factories/taskResources";
import {
  workspaceLoaded,
  browserRootExpansionChanged,
} from "../features/workspace/state/workspaceSlice";
import { sidebarHiddenSet, sidebarViewChanged } from "../store/slices/uiPrefsSlice";
import * as sourceService from "../services/sourceBrowser";
import * as workspaceService from "../services/workspace";
import * as gitService from "../services/git";
import type { FileTreeEntry, TaskSummary } from "../types";

vi.mock("../services/sourceBrowser");
vi.mock("../services/workspace");
vi.mock("../services/git");
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionsSidebarPane: () => null }));
vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: async () => null }),
}));
const checkout = resourceCheckout();
const primary = resourceCheckout("app", "primary");
const other = resourceCheckout("other");
const scratch = "/ws/tmp/E0001/T0001";
const entry = (path: string, directory = true): FileTreeEntry => ({
  path,
  name: path.split("/").pop()!,
  isDirectory: directory,
  isFile: !directory,
});
const listings: Record<string, FileTreeEntry[]> = {
  "/ws": [entry("/ws/tmp")],
  "/ws/tmp": [entry("/ws/tmp/E0001")],
  "/ws/tmp/E0001": [entry(scratch)],
  [scratch]: [entry(`${scratch}/smoke.log`, false)],
};
const task = makeTaskSummary({
  kanban: makeKanbanMetadata({ repositories: [resourceRepo(), resourceRepo("other")] }),
});
const resourceSummary = (tasks: TaskSummary[]) =>
  makePivanWorkspaceWithTasks(tasks, { epicId: "E0001", epicSlug: "test" });
const summary = resourceSummary([task]);
const card = deriveKanbanCards(summary.epics)[0];
function Browser({ search = false }: { search?: boolean }) {
  const [isFileSearchVisible, setIsFileSearchVisible] = useState(search);
  return (
    <Sidebar
      isFileSearchVisible={isFileSearchVisible}
      setIsFileSearchVisible={setIsFileSearchVisible}
      fileSearchQuery={search ? "old query" : ""}
      setFileSearchQuery={vi.fn()}
      fileSearchResults={[]}
      isSearchingFiles={false}
      projectTreeRef={createRef()}
      fileSearchInputRef={createRef()}
    />
  );
}
function setup(mode: "kanban" | "cockpit", displayedTask = task) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(resourceSummary([displayedTask])));
  store.dispatch(sidebarHiddenSet(true));
  store.dispatch(browserRootExpansionChanged(false));
  const onOpenArtifact = vi.fn();
  const content = (next: TaskSummary = displayedTask) => (
    <>
      <Browser search />
      <KanbanTaskDetailContent
        card={next === task ? card : deriveKanbanCards(resourceSummary([next]).epics)[0]}
        mode={mode}
        onOpenArtifact={onOpenArtifact}
      />
    </>
  );
  const view = renderWithProviders(content(), { store });
  return {
    ...view,
    content,
    onOpenArtifact,
    resources: () => within(screen.getByRole("region", { name: "Task resources" })),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  installResizeObserverMock();
  vi.mocked(sourceService.readSourceCatalog).mockResolvedValue([checkout, primary, other]);
  vi.mocked(sourceService.readSourceDirectory).mockImplementation(async (path) => [
    entry(`${path}/source child`),
  ]);
  vi.mocked(gitService.listAllGitChanges).mockResolvedValue([
    resourceGit(checkout),
    resourceGit(other),
  ]);
  vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) => {
    if (!(path in listings)) throw new Error("Scratch absent");
    return listings[path];
  });
});

describe.each(["kanban", "cockpit"] as const)(
  "%s shared resources with connected browser",
  (mode) => {
    it("does not navigate on read; reveals each resource kind with visible contents and preserves displayed context", async () => {
      const view = setup(mode);
      const state = view.store.getState();
      const context = {
        tabs: state.tabs,
        selection: state.selection,
        sessions: state.sessions,
        harness: state.harness,
        panel: state.uiPrefs.activeCockpitRailPanel,
      };
      const worktreeButton = () =>
        view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      await waitFor(() => expect(worktreeButton()).toBeEnabled());
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(
        view.resources().getByRole("button", { name: /^Reveal other · Worktree/ }),
      ).toBeEnabled();
      expect(
        view.resources().getByRole("button", { name: /^Reveal other · Primary clone/ }),
      ).toBeDisabled();
      for (const [label, target] of [
        [/^Reveal app · Worktree/, checkout.path],
        [/^Reveal app · Primary clone/, primary.path],
      ] as const) {
        fireEvent.click(view.resources().getByRole("button", { name: label }));
        await waitFor(() => expect(view.store.getState().sourceBrowser.selected).toBe(target));
        expect(view.store.getState().uiPrefs).toMatchObject({
          sidebarHidden: false,
          sidebarView: "project",
          filesSubtab: "sources",
        });
        const pane = screen.getByRole("tabpanel", { name: "Sources" });
        expect(within(pane).getAllByText("source child").length).toBeGreaterThan(0);
        expect(view.store.getState().sourceBrowser.expanded).toContain(target);
      }
      fireEvent.click(view.resources().getByRole("button", { name: /^Reveal Scratch/ }));
      await waitFor(() =>
        expect(view.store.getState().workspace.projectSelectedPath).toBe(scratch),
      );
      expect(view.store.getState().workspace.browserRootExpanded).toBe(true);
      expect(view.store.getState().uiPrefs.filesSubtab).toBe("workspace");
      expect(
        within(screen.getByRole("tabpanel", { name: "Workspace" })).getByText("smoke.log"),
      ).toBeVisible();
      const after = view.store.getState();
      expect({
        tabs: after.tabs,
        selection: after.selection,
        sessions: after.sessions,
        harness: after.harness,
        panel: after.uiPrefs.activeCockpitRailPanel,
      }).toEqual(context);
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
      expect(view.onOpenArtifact).toHaveBeenCalledWith(task, "checklist.md");
    });
    it("keeps directory IO bounded across unrelated dirty Git facts", async () => {
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
        ).toBeEnabled(),
      );
      const reads = vi.mocked(sourceService.readSourceDirectory).mock.calls.length;
      const scratchReads = vi.mocked(workspaceService.readWorkspaceDirectory).mock.calls.length;
      for (let index = 0; index < 5; index++)
        act(() =>
          view.store.dispatch(
            allReposGitStatusRefreshed([
              resourceGit(checkout, {
                files: [
                  {
                    path: `${checkout.path}/changed-${index}`,
                    repoRelativePath: `changed-${index}`,
                    status: "M",
                  },
                ],
              }),
              resourceGit(other),
            ]),
          ),
        );
      await act(async () => {});
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(reads);
      expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledTimes(scratchReads);
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
    });
    it("shows catalog failure without claiming stale source rows available", async () => {
      vi.mocked(sourceService.readSourceCatalog).mockRejectedValueOnce(new Error("Catalog denied"));
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getAllByText(/Source catalog unavailable.*Catalog denied/).length,
        ).toBeGreaterThan(0),
      );
      expect(
        view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
      ).toBeDisabled();
      expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();
    });
    it("rejects obsolete shallow availability results after a workspace switch", async () => {
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(workspaceService.readWorkspaceDirectory).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const view = setup(mode);
      await vi.waitFor(() =>
        expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledWith(scratch),
      );
      act(() => view.store.dispatch(workspaceLoaded({ ...summary, root: "/other", epics: [] })));
      await act(async () => finish([]));
      expect(view.resources().getByRole("button", { name: /^Reveal Scratch/ })).toBeDisabled();
      expect(
        view.resources().getByText("Canonical task scratch identity unavailable."),
      ).toBeVisible();
      expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
    });
    it("shows shallow read failures and missing scratch disabled without creation/fallback", async () => {
      vi.mocked(sourceService.readSourceDirectory).mockRejectedValue(new Error("Checkout removed"));
      vi.mocked(workspaceService.readWorkspaceDirectory).mockRejectedValue(
        new Error("Scratch expired"),
      );
      const view = setup(mode);
      await waitFor(() => expect(view.resources().getByText(/Scratch expired/)).toBeVisible());
      expect(view.resources().getByRole("button", { name: /^Reveal Scratch/ })).toBeDisabled();
      expect(
        view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
      ).toBeDisabled();
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
      expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      expect(workspaceService.createWorkspaceFile).not.toHaveBeenCalled();
      expect(sourceService.createSourceEntry).not.toHaveBeenCalled();
    });
    it("retains a meaningful reveal error after deletion between display and click", async () => {
      const view = setup(mode);
      const button = () => view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      await waitFor(() => expect(button()).toBeEnabled());
      vi.mocked(sourceService.readSourceDirectory).mockRejectedValueOnce(new Error("Path deleted"));
      fireEvent.click(button());
      await waitFor(() =>
        expect(view.resources().getByText(/Reveal failed.*Path deleted/)).toBeVisible(),
      );
      expect(button()).toBeDisabled();
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
    });
    it("aborts an old task's pending reveal when the displayed task switches", async () => {
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
        ).toBeEnabled(),
      );
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }));
      await waitFor(() => expect(view.resources().getByText("Revealing…")).toBeVisible());
      await vi.waitFor(() => expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(4));
      const next = makeTaskSummary({
        id: "T0002",
        path: "/ws/epics/E0001-test/T0002-next",
        kanban: null,
      });
      view.rerender(view.content(next));
      await act(async () => finish([]));
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(view.resources().getByText("No task repository metadata recorded.")).toBeVisible();
    });
    it("a newer explicit sidebar gesture cancels pending reveal rather than switching back", async () => {
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
        ).toBeEnabled(),
      );
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }));
      await vi.waitFor(() => expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(4));
      act(() => view.store.dispatch(sidebarViewChanged("tasks")));
      await act(async () => finish([]));
      await waitFor(() =>
        expect(view.resources().getByText(/Browsing intent changed/)).toBeVisible(),
      );
      expect(view.store.getState().uiPrefs.sidebarView).toBe("tasks");
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
    });
  },
);
