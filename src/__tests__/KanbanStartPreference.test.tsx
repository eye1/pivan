import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import { kanbanStartPreferenceCommitted, uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({ levels: [] })),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({ settings: {} })),
  piRpcResolveSessionPath: vi.fn(async () => null),
}));

const key = "pivan.kanban-stay-in-kanban-by-workspace";
const rootA = "/one/workspace";
const rootB = "/two/workspace";
const task = makeTaskSummary({
  id: "T0897",
  slug: "stay-preference",
  statusText: "🟡 Not started",
  progressPercent: 0,
  kanban: makeKanbanMetadata({
    modeType: "Dispatcher-managed",
    currentLane: "Intake",
    substate: "Ready",
    scheduler: null,
  }),
});

function setup(onStart = vi.fn(async () => {}), root = rootA) {
  const store = createTestStore();
  const board = (workspaceRoot: string) => (
    <KanbanBoardPane
      workspace={{ ...makePivanWorkspaceWithTasks([task]), root: workspaceRoot }}
      selectedTaskPath={null}
      onOpenTask={vi.fn()}
      onOpenArtifact={vi.fn()}
      onStartDispatcher={onStart}
    />
  );
  const result = renderWithProviders(board(root), { store });
  return {
    ...result,
    store,
    onStart,
    switchWorkspace: (next: string) => result.rerender(board(next)),
  };
}
function open() {
  fireEvent.click(
    within(screen.getByText("stay-preference").closest("article")!).getByRole("button", {
      name: "Start task",
    }),
  );
  return screen.getByRole("checkbox", { name: "Stay in Kanban" });
}
function submit() {
  fireEvent.submit(screen.getByRole("form", { name: "Kanban start task confirmation" }));
}
async function closed() {
  await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
}

beforeEach(() => localStorage.clear());

describe("successful Start workspace preference", () => {
  it("orders footer controls as Stay in Kanban, Cancel, Start task", () => {
    setup();
    const checkbox = open();
    const footer = checkbox.closest(".kanban-transition-actions")!;
    const cancel = within(footer as HTMLElement).getByRole("button", { name: "Cancel" });
    const start = within(footer as HTMLElement).getByRole("button", { name: "Start task" });

    expect(Array.from(footer.querySelectorAll("input, button"))).toEqual([checkbox, cancel, start]);
    expect(cancel).toHaveAttribute("type", "button");
    expect(start).toHaveAttribute("type", "submit");
    fireEvent.click(within(footer as HTMLElement).getByText("Stay in Kanban"));
    expect(checkbox).toBeChecked();
  });

  it("defaults off, saves checked only on success, restores across tasks/restart and commits false", async () => {
    const result = setup();
    const checkbox = open();
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(localStorage.getItem(key)).toBeNull();
    submit();
    await closed();
    expect(result.onStart).toHaveBeenCalledWith(task, expect.any(Object), undefined, {
      stayInKanban: true,
    });
    expect(open()).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    result.unmount();
    const restarted = setup();
    expect(restarted.store.getState().uiPrefs.kanbanStayInKanbanByWorkspace[rootA]).toBe(true);
    fireEvent.click(open());
    submit();
    await closed();
    expect(JSON.parse(localStorage.getItem(key)!)[rootA]).toBe(false);
    expect(open()).not.toBeChecked();
  });

  it("does not save Cancel or failed Start and discards cancelled drafts", async () => {
    localStorage.setItem(key, JSON.stringify({ [rootA]: true }));
    const result = setup(
      vi.fn(async () => {
        throw new Error("late startup failure");
      }),
    );
    fireEvent.click(open());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(open()).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Stay in Kanban" }));
    submit();
    await screen.findByText("late startup failure");
    expect(result.store.getState().uiPrefs.kanbanStayInKanbanByWorkspace[rootA]).toBe(true);
    expect(JSON.parse(localStorage.getItem(key)!)[rootA]).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(open()).toBeChecked();
  });

  it("locks pending choice, prevents duplicate starts and saves to the captured workspace after switching", async () => {
    let resolve!: () => void;
    const onStart = vi.fn(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    const result = setup(onStart);
    fireEvent.click(open());
    submit();
    expect(screen.getByRole("checkbox", { name: "Stay in Kanban" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();
    submit();
    expect(onStart).toHaveBeenCalledTimes(1);
    result.switchWorkspace(rootB);
    act(() => resolve());
    await closed();
    expect(result.store.getState().uiPrefs.kanbanStayInKanbanByWorkspace).toEqual({
      [rootA]: true,
    });
    expect(open()).not.toBeChecked();
    submit();
    act(() => resolve());
    await closed();
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ [rootA]: true, [rootB]: false });
    result.switchWorkspace(rootA);
    expect(open()).toBeChecked();
  });

  it("retains successful preference when navigation unmounts the board before fulfillment", async () => {
    let resolve!: () => void;
    const result = setup(
      vi.fn(
        () =>
          new Promise<void>((done) => {
            resolve = done;
          }),
      ),
    );
    fireEvent.click(open());
    submit();
    result.unmount();
    await act(async () => resolve());
    expect(result.store.getState().uiPrefs.kanbanStayInKanbanByWorkspace[rootA]).toBe(true);
  });

  it("does not persist without workspace identity", async () => {
    const result = setup(undefined, "");
    fireEvent.click(open());
    submit();
    await closed();
    expect(result.store.getState().uiPrefs.kanbanStayInKanbanByWorkspace).toEqual({});
    expect(localStorage.getItem(key)).toBeNull();
  });
});

describe("safe committed preference storage", () => {
  it.each(["broken", "true", "[]", "null", '{"/one/workspace":"true"}'])(
    "rejects invalid storage %s",
    (raw) => {
      localStorage.setItem(key, raw);
      expect(uiPrefsSlice.getInitialState().kanbanStayInKanbanByWorkspace).toEqual({});
    },
  );
  it("filters malformed entries while preserving separate full roots on a fresh store", () => {
    localStorage.setItem(key, JSON.stringify({ [rootA]: true, [rootB]: false, invalid: 1 }));
    expect(createTestStore().getState().uiPrefs.kanbanStayInKanbanByWorkspace).toEqual({
      [rootA]: true,
      [rootB]: false,
    });
  });
  it("keeps the in-memory preference usable when storage is unavailable", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("unavailable");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      const store = createTestStore();
      expect(store.getState().uiPrefs.kanbanStayInKanbanByWorkspace).toEqual({});
      store.dispatch(kanbanStartPreferenceCommitted({ workspaceRoot: rootA, stayInKanban: true }));
      expect(store.getState().uiPrefs.kanbanStayInKanbanByWorkspace[rootA]).toBe(true);
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });
});
