import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { act, fireEvent, screen } from "@testing-library/react";
import { startFileWatcherListener } from "../app/events/fileWatcher";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { cockpitContentLoaded, taskRemembered } from "../store/slices/sessionsSlice";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import { checklistProgress, parseChecklistDocument } from "../shared/documents/checklist-parser";
import {
  createTestStore,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
  makeProjectFileTab,
} from "./factories";
import { renderWithProviders } from "./test-utils";
import type { WorkspaceSummaryPatch } from "../types";

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: { path: string; kind: string } }) => void>(),
}));
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name, callback) => {
    handlers.set(name, callback);
    return () => {
      handlers.delete(name);
    };
  }),
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

const taskA = "/ws/epics/E0007-pivan/T0001-a";
const taskB = "/ws/epics/E0007-pivan/T0002-b";
const checklist = (checked: number, total: number) =>
  `# Checklist\n## Status: 🟡 In progress\n## Phases\n### Phase 1 — Work\n${Array.from({ length: total }, (_, i) => `- [${i < checked ? "x" : " "}] Work ${i + 1}`).join("\n")}`;
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
  vi.stubEnv("VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP", "1");
  handlers.clear();
  shell.reset();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  [8, 12],
  [12, 18],
])(
  "refreshes ordinary background sessions and first revisit to %i/%i with matching header",
  async (checked, total) => {
    const files = new Map([
      [`${taskA}/checklist.md`, checklist(1, 4)],
      [`${taskB}/checklist.md`, checklist(0, total)],
    ]);
    const summary = () =>
      makePivanWorkspaceWithTasks(
        [taskA, taskB].map((path) =>
          makeTaskSummary({
            path,
            progressPercent: checklistProgress(
              parseChecklistDocument(files.get(`${path}/checklist.md`)!),
            ).percent,
          }),
        ),
        { epicSlug: "pivan" },
      );
    vi.mocked(invoke)
      .mockReset()
      .mockImplementation(async (command, args) => {
        if (command === "read_workspace_file") {
          const path = (args as { path: string }).path;
          if (!files.has(path)) throw new Error("missing");
          return files.get(path);
        }
        if (command === "refresh_workspace_summary_paths") {
          expect(args).toEqual({ workspaceRoot: "/ws", paths: [`${taskB}/checklist.md`] });
          const workspace = summary();
          return {
            root: workspace.root,
            epics: [],
            tasks: workspace.epics
              .flatMap((epic) => epic.tasks)
              .filter((task) => task.path === taskB),
            removedEpicPaths: [],
            removedTaskPaths: [],
            epicOrder: null,
            taskOrders: {},
            repos: null,
            historicalTaskPaths: null,
          } satisfies WorkspaceSummaryPatch;
        }
        if (command === "request_ci_monitor_run") return undefined;
        throw new Error(`Unexpected native command: ${command}`);
      });
    const defaults = createTestStore().getState();
    const store = createTestStore({
      workspace: { ...defaults.workspace, summary: summary() },
      tabs: {
        ...defaults.tabs,
        byId: {
          dirty: makeProjectFileTab({
            id: "dirty",
            path: `${taskB}/checklist.md`,
            content: "unsaved buffer",
            isDirty: true,
          }),
        },
      },
      harness: {
        ...defaults.harness,
        liveCockpitSessionId: 1,
        piRpcSessionIds: [1, 2, 3],
        piRpcSessionIdByCockpitId: {
          1: "implementation-a",
          2: "implementation-b",
          3: "implementation-b-second",
        },
      },
      uiPrefs: { ...defaults.uiPrefs, activeCockpitRailPanel: "plan" },
    });
    for (const [sessionId, path] of [
      [1, taskA],
      [2, taskB],
      [3, taskB],
    ] as const) {
      store.dispatch(taskRemembered({ sessionId, taskPath: path }));
      store.dispatch(
        cockpitContentLoaded({
          sessionId,
          checklistPath: `${path}/checklist.md`,
          checklistContent: files.get(`${path}/checklist.md`)!,
          tracePath: null,
          traceContent: null,
          frictionPath: null,
          frictionContent: null,
          planPath: `${path}/plan.md`,
          planContent: "# Keep plan",
        }),
      );
    }
    renderWithProviders(<TaskCockpitPane />, { store });
    stop = await startFileWatcherListener(store.dispatch, store.getState);
    const before = store.getState();
    const emit = () =>
      handlers.get("file-changed")!({
        payload: { path: `${taskB}/checklist.md`, kind: "modified" },
      });
    await act(async () => {
      files.delete(`${taskB}/checklist.md`);
      emit();
      await vi.advanceTimersByTimeAsync(60);
      files.set(`${taskB}/checklist.md`, checklist(checked, total));
      for (let i = 0; i < 20; i++) emit();
      await vi.advanceTimersByTimeAsync(600);
    });
    for (const id of [2, 3])
      expect(store.getState().sessions.byId[id].cockpitChecklistContent).toBe(
        checklist(checked, total),
      );
    expect(store.getState().sessions.byId[1]).toBe(before.sessions.byId[1]);
    const afterTasks = store.getState().workspace.summary?.epics[0].tasks;
    expect(afterTasks?.[0]).toBe(before.workspace.summary?.epics[0].tasks[0]);
    expect(afterTasks?.[1].progressPercent).toBe(67);
    expect(store.getState().selection).toBe(before.selection);
    expect(store.getState().tabs.byId.dirty).toBe(before.tabs.byId.dirty);
    expect(store.getState().tabs.activeTabId).toBe(before.tabs.activeTabId);
    expect(store.getState().harness.liveCockpitSessionId).toBe(1);
    expect(screen.getByRole("button", { name: "Plan" }).getAttribute("aria-pressed")).toBe("true");
    act(() => {
      store.dispatch(userLiveSessionChanged(2));
    });
    expect(screen.getByRole("button", { name: /Checklist/ }).textContent).toContain(
      `${checked}/${total}`,
    );
    expect(screen.getByText("67%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Checklist/ }));
    expect(document.querySelectorAll(".checklist-item.done")).toHaveLength(checked);
    expect(screen.getByText(`Work ${total}`)).toBeTruthy();
    expect(
      vi.mocked(invoke).mock.calls.filter(([command]) => command === "read_workspace_file"),
    ).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    const edited = checklist(checked, total)
      .replace("[x] Work 1\n", "[ ] Work 1\n")
      .replace(`[ ] Work ${total}`, `[-] Work ${total}`);
    await act(async () => {
      files.set(`${taskB}/checklist.md`, edited);
      emit();
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(screen.getByRole("button", { name: "Plan" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Checklist/ }).textContent).toContain(
      `${checked - 1}/${total - 1}`,
    );
    expect(
      screen.getByText(`${checklistProgress(parseChecklistDocument(edited)).percent}%`),
    ).toBeTruthy();
    expect(store.getState().sessions.byId[3].cockpitChecklistContent).toBe(edited);
  },
);
