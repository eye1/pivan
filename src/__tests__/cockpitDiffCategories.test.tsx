import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  type CockpitDiffRoots,
  filterCockpitDiffFiles,
  getSessionFiles,
} from "../features/cockpit/domain/cockpit";
import { deriveDesiredCockpitDiff } from "../features/cockpit/domain/diffSelection";
import { useCockpitDiffRoot } from "../features/cockpit/hooks/useCockpitDiffRoot";
import { getPivanWorktreeRootInfo } from "../services/workspace";
import { createTestStore, makeCockpitTurn, makeWorkspaceSummary } from "./factories/index";
import { cockpitDiffCategoryToggled } from "../store/slices/uiPrefsSlice";
import { sessionRemoved, sessionsSlice } from "../store/slices/sessionsSlice";
import { userLiveSessionChanged, agentBusy, fileEdited } from "../store/slices/harnessSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { selectCockpitSessionFiles } from "../features/cockpit/state/cockpitSelectors";
import { DEFAULT_COCKPIT_DIFF_FILTERS } from "../shared/cockpitFacts";

vi.mock("../services/workspace", () => ({ getPivanWorktreeRootInfo: vi.fn() }));
const roots = { workspaceRoot: "/selected ws", worktreeRoot: "/custom trees" };

// Observe category ownership through the production projection rather than exporting
// private policy only for tests. Independent single-category projections must agree.
function classifyCockpitDiffPath(path: string, context: CockpitDiffRoots) {
  const files = getSessionFiles([
    makeCockpitTurn({
      files: {
        [path]: {
          path,
          firstEditTs: 1,
          lastEditTs: 1,
          edits: [{ ts: 1, before: "a", after: "b" }],
        },
      },
    }),
  ]);
  return (
    (["worktree", "scratch", "taskHarness"] as const).find(
      (category) =>
        filterCockpitDiffFiles(files, context, {
          worktree: category === "worktree",
          scratch: category === "scratch",
          taskHarness: category === "taskHarness",
        }).length > 0,
    ) ?? null
  );
}

describe("exclusive captured Diff categories", () => {
  it.each([
    ["/custom trees/pivan/task/src/file.ts", "worktree"],
    ["/custom trees/pivan-workspace/task/epics/E0005/T1634/kanban.json", "worktree"],
    ["/custom trees/pivan/task/README.md", "worktree"],
    ["/selected ws/tmp/E0007/T0283/source-worktree/tests/ai.test.ts", "worktree"],
    ["/selected ws/tmp/E0005/T1634/source-worktrees/pivan/epics/x/checklist.md", "worktree"],
    ["/selected ws/epics/E0005-pivan/T0827-old/tmp/source-worktree/README.md", "worktree"],
    ["/selected ws/repos/_worktrees/pivan/e0005-t1634/epics/x/kanban.json", "worktree"],
    ["/selected ws/tmp/E0005/T1634/pr-body.md", "scratch"],
    ["/selected ws/tmp/E0005/T1634/evidence/checklist.md", "scratch"],
    ["/selected ws/tmp/E0005/T1634/disposable/log.txt", "scratch"],
    ["/selected ws/epics/E0005-pivan/T1634/kanban.json", "taskHarness"],
    ["/selected ws/epics/E0005-pivan/T1634/content/unknown.bin", "taskHarness"],
    ["/selected ws/epics/E0005-pivan/T1634/tech-spec.md", "taskHarness"],
    ["/app/repositories/pivan/README.md", null],
    ["/selected ws/repos/pivan/epics/x/checklist.md", null],
    ["/custom trees-other/pivan/task/file.ts", null],
    ["/foreign/tmp/E0005/T1634/source-worktree/file.ts", null],
    ["/foreign/epics/E0005/T1634/checklist.md", null],
    ["/selected ws/README.md", null],
    ["/selected ws/reports/notes.md", null],
    ["/selected ws/arbitrary/source-worktree/file.ts", null],
    ["/selected ws/tmp/unrelated/file.ts", null],
    ["/selected ws/tmp/E0005/T1634/../../other.txt", null],
    ["/custom trees/pivan/task/../file.ts", null],
    ["relative/epics/checklist.md", null],
    ["/custom trees", null],
    ["/custom trees/pivan/task", null],
    ["/selected ws/tmp/E0005/T1634", null],
    ["/selected ws/tmp/E0005/T1634/source-worktree", null],
    ["/selected ws/tmp/E0005/T1634/source-worktrees/pivan", null],
    ["/selected ws/epics/E0005-pivan/T0827/tmp/source-worktree/README.md", "worktree"],
  ] as const)("%s → %s", (path, expected) => {
    expect(classifyCockpitDiffPath(path, roots)).toBe(expected);
  });

  it("does not infer physical worktrees or a foreign workspace from missing context", () => {
    expect(
      classifyCockpitDiffPath("/app/worktrees/pivan/task/file.ts", {
        workspaceRoot: null,
        worktreeRoot: null,
      }),
    ).toBeNull();
    expect(
      classifyCockpitDiffPath("/selected ws/epics/x/file.md", {
        workspaceRoot: null,
        worktreeRoot: "/custom trees",
      }),
    ).toBeNull();
    expect(
      classifyCockpitDiffPath("/selected ws//tmp/E0005/T1634/source-worktree/file.ts", roots),
    ).toBe("worktree");
  });

  it("filters a union without copying records, changing chronology or duplicating overlapping roles", () => {
    const paths = [
      "/custom trees/pivan/task/epics/x/kanban.json",
      "/selected ws/tmp/E0005/T1634/source-worktree/epics/x/kanban.json",
      "/selected ws/tmp/E0005/T1634/log.md",
      "/selected ws/epics/x/new-artifact.xyz",
      "/app/repositories/pivan/file.ts",
    ];
    const files = getSessionFiles([
      makeCockpitTurn({
        files: Object.fromEntries(
          paths.map((path, i) => [
            path,
            {
              path,
              firstEditTs: i,
              lastEditTs: i,
              edits: [{ ts: i, before: "a", after: "b", toolName: "write" }],
            },
          ]),
        ),
      }),
    ]);
    const visible = filterCockpitDiffFiles(files, roots, {
      worktree: true,
      scratch: true,
      taskHarness: true,
    });
    expect(visible.map((file) => file.path)).toEqual(paths.slice(0, 4).reverse());
    expect(visible.every((file) => files.includes(file))).toBe(true);
    expect(visible.every((file) => file.hasWrite && file.editCount === 1)).toBe(true);
    expect(
      filterCockpitDiffFiles(files, roots, { worktree: false, scratch: false, taskHarness: false }),
    ).toEqual([]);
    const selected = { path: paths[0] };
    expect(deriveDesiredCockpitDiff(visible, selected)).toBe(selected);
    expect(deriveDesiredCockpitDiff(visible.slice(0, 2), selected)).toEqual({ path: paths[3] });
    expect(deriveDesiredCockpitDiff([], selected)).toBeNull();
  });
});

describe("app-run Diff filter lifetime and connected projection", () => {
  it("shares user choices across session navigation/removal and resets only in a fresh store", () => {
    const store = createTestStore();
    expect(store.getState().uiPrefs.cockpitDiffFilters).toEqual(DEFAULT_COCKPIT_DIFF_FILTERS);
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/selected ws" })));
    store.dispatch(userLiveSessionChanged(1));
    store.dispatch(agentBusy({ sessionId: 1, now: 1 }));
    for (const [i, path] of [
      "/selected ws/tmp/E0005/T1634/source-worktree/a.ts",
      "/selected ws/tmp/E0005/T1634/checklist.md",
      "/selected ws/epics/x/kanban.json",
      "/app/repositories/pivan/a.ts",
    ].entries()) {
      store.dispatch(
        fileEdited({
          sessionId: 1,
          filePaths: [path],
          now: 10 + i,
          diffPayload: { before: "a", after: "b" },
        }),
      );
    }
    const visible = () => selectCockpitSessionFiles(store.getState());
    expect(visible().map((file) => file.path)).toEqual([
      "/selected ws/tmp/E0005/T1634/source-worktree/a.ts",
    ]);
    store.dispatch(agentBusy({ sessionId: 1, now: 20 }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/selected ws/tmp/E0005/T1634/source-worktree/a.ts"],
        now: 21,
        diffPayload: { before: "b", after: "c" },
      }),
    );
    expect(visible()).toHaveLength(1);
    expect(visible()[0].editCount).toBe(2);
    store.dispatch(cockpitDiffCategoryToggled("scratch"));
    store.dispatch(cockpitDiffCategoryToggled("taskHarness"));
    expect(visible()).toHaveLength(3);
    store.dispatch(userLiveSessionChanged(2));
    expect(visible()).toEqual([]);
    store.dispatch(sessionRemoved(2));
    store.dispatch(sessionsSlice.actions.sessionCreated(3));
    store.dispatch(userLiveSessionChanged(1));
    expect(visible()).toHaveLength(3);
    for (const category of ["worktree", "scratch", "taskHarness"] as const)
      store.dispatch(cockpitDiffCategoryToggled(category));
    expect(visible()).toEqual([]);
    expect(createTestStore().getState().uiPrefs.cockpitDiffFilters).toEqual(
      DEFAULT_COCKPIT_DIFF_FILTERS,
    );
  });
});

describe("existing worktree-root capability lifetime", () => {
  it("reads once per workspace, rejects stale completion and reports unavailability", async () => {
    let resolveOld!: (value: { root: string }) => void;
    vi.mocked(getPivanWorktreeRootInfo)
      .mockReset()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
      )
      .mockResolvedValueOnce({ root: "/new trees" });
    const { result, rerender, unmount } = renderHook(({ root }) => useCockpitDiffRoot(root), {
      initialProps: { root: "/old ws" },
    });
    expect(result.current.status).toBe("loading");
    rerender({ root: "/new ws" });
    await waitFor(() => expect(result.current.root).toBe("/new trees"));
    await act(async () => resolveOld({ root: "/stale trees" }));
    expect(result.current.root).toBe("/new trees");
    rerender({ root: "/new ws" });
    expect(getPivanWorktreeRootInfo).toHaveBeenCalledTimes(2);
    vi.mocked(getPivanWorktreeRootInfo).mockRejectedValueOnce(new Error("unavailable"));
    rerender({ root: "/third ws" });
    expect(result.current.root).toBeNull();
    await waitFor(() => expect(result.current.status).toBe("unavailable"));
    unmount();
  });
});
