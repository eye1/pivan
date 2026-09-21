import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TaskSuccessorControl } from "../components/kanban/TaskSuccessorControl";
import { KanbanTaskDetailContent } from "../components/kanban/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../lib/kanbanBoard";
import { hasSuccessorEvidence, isSuccessorCandidate } from "../lib/taskSuccessorVisibility";
import { hasReadyTaskSuccessor, type SuccessorSnapshot } from "../services/taskSuccessor";
import { summaryRefreshed } from "../store/slices/workspaceSlice";
import type { TaskSummary } from "../types";
import { makeKanbanMetadata, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { renderWithProviders } from "./test-utils";

const workspaceDefaults = {
  epicColourAssignments: {},
  directoryEntries: {},
  expandedPaths: [],
  loadingDirectories: [],
  projectSelectedPath: null,
};
function argument(args: InvokeArgs | undefined, key: string): unknown {
  return args &&
    !Array.isArray(args) &&
    !(args instanceof Uint8Array) &&
    !(args instanceof ArrayBuffer)
    ? args[key]
    : undefined;
}

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const current = makeTaskSummary();
const candidate = makeTaskSummary({
  id: "T0002",
  path: "/ws/epics/E0001-test/T0002-next",
  statusText: "🟡 Not started",
});
let snapshot: SuccessorSnapshot;
let ready: boolean;
beforeEach(() => {
  vi.mocked(invoke).mockReset();
  snapshot = {};
  ready = true;
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    if (argument(args, "operation") === "snapshot") return snapshot;
    if (argument(args, "operation") === "readiness") return { ready };
    if (_command === "task_successor_configure") {
      snapshot = { successor: candidate.path, enabled: argument(args, "successor") !== null };
      return { status: argument(args, "successor") === null ? "revoked" : "authorized" };
    }
    throw new Error(`Unexpected authority call: ${_command}`);
  });
});
function renderControl(tasks = [current, candidate]) {
  return renderWithProviders(
    <TaskSuccessorControl taskPath={current.path} statusText={current.statusText} />,
    {
      preloadedState: {
        workspace: {
          ...workspaceDefaults,
          summary: makePivanWorkspaceWithTasks(tasks, { root: "/ws" }),
        },
      },
    },
  );
}
async function settled() {
  await waitFor(() =>
    expect(screen.queryByText(/Checking successor availability/)).not.toBeInTheDocument(),
  );
}
function operations() {
  return vi
    .mocked(invoke)
    .mock.calls.filter(([command]) => command.startsWith("task_successor"))
    .map(([command, args]) => argument(args, "operation") ?? command);
}

describe.each(["kanban", "cockpit"] as const)("%s shared successor visibility", (mode) => {
  it.each([
    ["open, ready", false, true, {}, true],
    ["no ready candidate", false, false, {}, false],
    ["Done even with candidates", true, true, {}, false],
    ["Done authorized", true, false, { enabled: true, successor: candidate.path }, true],
    ["revoked configuration", true, false, { enabled: false, successor: candidate.path }, true],
    ["retained outcome", true, false, { statuses: ["uncertain"] }, true],
    ["retained message", false, false, { messages: ["Inspect failed handoff"] }, true],
    ["blank messages only", false, false, { messages: ["", "  "] }, false],
  ] as const)("%s", async (_name, done, eligible, evidence, visible) => {
    ready = eligible;
    snapshot = { ...evidence } as SuccessorSnapshot;
    const task = { ...current, statusText: done ? "✅ Done" : "🟡 In progress" };
    const summary = makePivanWorkspaceWithTasks([task, candidate], { root: "/ws" });
    renderWithProviders(
      <KanbanTaskDetailContent
        card={deriveKanbanCards(summary.epics)[0]}
        mode={mode}
        onOpenArtifact={vi.fn()}
      />,
      { preloadedState: { workspace: { ...workspaceDefaults, summary } } },
    );
    expect(screen.queryByRole("button", { name: "Authorize successor" })).toBeNull();
    await settled();
    expect(Boolean(screen.queryByRole("region", { name: "Automatic successor" }))).toBe(visible);
    expect(screen.getByText("Task brief")).toBeInTheDocument();
    expect(operations().every((op) => op === "snapshot" || op === "readiness")).toBe(true);
    if (done || hasSuccessorEvidence(snapshot)) expect(operations()).not.toContain("readiness");
  });
});

it("does not probe empty/self-only workspaces, and recomputes on workspace changes", async () => {
  const { store } = renderControl([current]);
  await settled();
  expect(operations()).not.toContain("readiness");
  expect(screen.queryByRole("region", { name: "Automatic successor" })).toBeNull();
  act(() =>
    store.dispatch(
      summaryRefreshed(makePivanWorkspaceWithTasks([current, candidate], { root: "/ws" })),
    ),
  );
  await screen.findByRole("button", { name: "Authorize successor" });
  ready = false;
  act(() =>
    store.dispatch(
      summaryRefreshed(makePivanWorkspaceWithTasks([current, candidate], { root: "/ws" })),
    ),
  );
  await settled();
  expect(screen.queryByRole("region", { name: "Automatic successor" })).toBeNull();
});

it.each(["snapshot", "readiness"])(
  "preserves %s failure diagnostics and supports refresh",
  async (operation) => {
    const implementation = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation((command, args) =>
      argument(args, "operation") === operation
        ? Promise.reject(new Error("unavailable"))
        : implementation(command, args),
    );
    renderControl();
    await screen.findByText(/unavailable/);
    expect(screen.queryByRole("button", { name: "Authorize successor" })).toBeNull();
    vi.mocked(invoke).mockImplementation(implementation);
    fireEvent.click(screen.getByRole("button", { name: "Refresh handoff" }));
    await screen.findByRole("button", { name: "Authorize successor" });
  },
);

it("preserves evidence on refresh failure and revocation remains explicit", async () => {
  snapshot = { enabled: true, successor: candidate.path, statuses: ["claimed"] };
  renderControl([current]);
  fireEvent.click(await screen.findByRole("button", { name: "Revoke successor" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("task_successor_configure", {
      predecessor: current.path,
      successor: null,
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Revoke successor" })).toBeDisabled(),
  );
  vi.mocked(invoke).mockRejectedValue(new Error("snapshot unreadable"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh handoff" }));
  await screen.findByText(/snapshot unreadable/);
  expect(screen.getByLabelText("Successor task")).toHaveValue(candidate.path);
});

it("authorizes only on the existing explicit gesture", async () => {
  renderControl();
  await screen.findByRole("button", { name: "Authorize successor" });
  fireEvent.change(screen.getByLabelText("Successor task"), { target: { value: candidate.path } });
  fireEvent.click(screen.getByRole("button", { name: "Authorize successor" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("task_successor_configure", {
      predecessor: current.path,
      successor: candidate.path,
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Revoke successor" })).toBeEnabled(),
  );
});

it("does not leak a delayed snapshot into a new task selection", async () => {
  let resolve!: (value: SuccessorSnapshot) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const { rerender } = renderControl();
  await waitFor(() => expect(resolve).toBeDefined());
  rerender(<TaskSuccessorControl taskPath={candidate.path} statusText="✅ Done" />);
  await act(async () =>
    resolve({ enabled: true, successor: "/old/secret", statuses: ["uncertain"] }),
  );
  await settled();
  expect(screen.queryByText(/old\/secret|uncertain/)).toBeNull();
  expect(screen.queryByRole("region", { name: "Automatic successor" })).toBeNull();
});

it("discards delayed readiness after workspace replacement", async () => {
  let resolve!: (value: { ready: boolean }) => void;
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    if (argument(args, "operation") === "readiness")
      return new Promise((done) => {
        resolve = done;
      });
    return {};
  });
  const { store } = renderControl();
  await waitFor(() => expect(resolve).toBeDefined());
  act(() => store.dispatch(summaryRefreshed(makePivanWorkspaceWithTasks([], { root: "/other" }))));
  await act(async () => resolve({ ready: true }));
  await settled();
  expect(screen.queryByRole("region", { name: "Automatic successor" })).toBeNull();
});

it("serializes readiness, skips cancelled work and short-circuits after a ready candidate", async () => {
  let resolve!: (value: { ready: boolean }) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const first = hasReadyTaskSuccessor(["one", "unused"], () => false);
  await waitFor(() => expect(resolve).toBeDefined());
  let cancelled = false;
  const second = hasReadyTaskSuccessor(["obsolete"], () => cancelled);
  cancelled = true;
  resolve({ ready: true });
  expect(await first).toBe(true);
  expect(await second).toBe(false);
  expect(vi.mocked(invoke).mock.calls).toHaveLength(1);
});

it.each([
  { statusText: "✅ Done" },
  { statusText: "🔴 Blocked" },
  { statusText: "🟡 In progress" },
  { statusText: "❌ Cancelled" },
  { taskCreationState: "creating" },
  { hasChecklist: false },
  { path: current.path },
  { path: "/foreign/epics/E0001-test/T0002-next" },
  { lock: { owner: "worker", started: "now" } },
  { kanban: makeKanbanMetadata({ modeType: "Manual", autonomyLevel: "A0" }) },
] satisfies Partial<TaskSummary>[])("prefilters ineligible candidate %j", (overrides) => {
  expect(isSuccessorCandidate({ ...candidate, ...overrides }, current.path, "/ws")).toBe(false);
});
