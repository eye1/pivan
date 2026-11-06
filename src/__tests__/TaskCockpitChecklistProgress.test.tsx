import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { renderWithProviders } from "./test-utils";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";
import {
  cockpitContentLoaded,
  taskRemembered,
  sessionCleared,
} from "../store/slices/sessionsSlice";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import { refreshCockpitContentForTouchedFiles } from "../store/thunks/harnessThunks";

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({ readWorkspaceFile: async () => "" });
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
const { readWorkspaceFile: readWorkspaceFileMock } = workspace.mocks;
vi.mock("../services/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/workspace")>()),
  readWorkspaceFile: workspace.mocks.readWorkspaceFile,
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

const taskPath = "/ws/epics/E0007/T0001-test";
const phases = (checked: number, total = 12) =>
  `# Checklist\n## Phases\n### Phase 1 — Work\n${Array.from({ length: total }, (_, index) => `- [${index < checked ? "x" : " "}] Work ${index + 1}`).join("\n")}`;
const badge = () =>
  screen.getByRole("button", { name: /Checklist/ }).querySelector(".task-cockpit-tab-badge");

function setup() {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    workspace: {
      ...defaults.workspace,
      summary: makePivanWorkspaceWithTasks([makeTaskSummary({ path: taskPath })]),
    },
    harness: { ...defaults.harness, liveCockpitSessionId: 1 },
    uiPrefs: { ...defaults.uiPrefs, activeCockpitRailPanel: "plan" },
  });
  renderWithProviders(<TaskCockpitPane />, { store });
  const load = (sessionId: number, path: string, checklistContent: string | null) => {
    if (checklistContent === null) {
      store.dispatch(sessionCleared(sessionId));
      store.dispatch(taskRemembered({ sessionId, taskPath: path }));
      return;
    }
    store.dispatch(taskRemembered({ sessionId, taskPath: path }));
    store.dispatch(
      cockpitContentLoaded({
        sessionId,
        checklistPath: `${path}/checklist.md`,
        checklistContent,
        tracePath: null,
        traceContent: null,
        frictionPath: null,
        frictionContent: null,
        planPath: `${path}/plan.md`,
        planContent: "# Plan",
      }),
    );
  };
  const refresh = () =>
    store.dispatch(
      refreshCockpitContentForTouchedFiles({
        sessionId: 1,
        filePaths: [`${taskPath}/checklist.md`],
      }),
    );
  return { store, load, refresh };
}

beforeEach(() => {
  workspace.reset();
  shell.reset();
});

describe("Cockpit Checklist progress integration", () => {
  it.each([
    [7, "7/12"],
    [0, "0/12"],
    [12, "12/12"],
  ] as const)("counts %i checked phase leaves", (checked, expected) => {
    const { load } = setup();
    act(() => load(1, taskPath, phases(checked)));
    expect(badge()?.textContent).toBe(expected);
  });

  it("counts nested checkbox leaves only and excludes all summary sections", () => {
    const { load } = setup();
    act(() =>
      load(
        1,
        taskPath,
        `# Checklist
## 👉 What's left
- [x] Repeated summary
## Phases
### Phase 1 — Group
- [x] Checked parent
  - [X] Completed leaf
  - [ ] Incomplete leaf
- Narrative parent
  - [x] Another leaf
- Narrative leaf
### Phase 2 — Empty group
## Outputs
- [x] Repeated output
## Dependencies
- [ ] External task
## Notes
- [x] Repeated note
`,
      ),
    );
    expect(badge()?.textContent).toBe("2/3");
  });

  it.each([
    null,
    "",
    "# Checklist\n## What's left\n- [x] Legacy summary",
    "## Phases\n### Phase 1\nNarrative only\n- A bullet",
  ])("hides unavailable or non-countable content %j", (content) => {
    const { load } = setup();
    act(() => load(1, taskPath, content));
    expect(badge()).toBeNull();
  });

  it("refreshes cancellation facts without changing selection, tabs or raw terminal counts", async () => {
    const { store, load, refresh } = setup();
    const content =
      "## Status: ✅ Done\n**Progress:** 100%\n## Phases\n- [-] Parent\n  - [x] Done\n  - [ ] Pending\n- [-] Removed";
    act(() => load(1, taskPath, content));
    expect(badge()?.textContent).toBe("1/2");
    const selection = store.getState().selection;
    const liveSession = store.getState().harness.liveCockpitSessionId;
    readWorkspaceFileMock.mockResolvedValueOnce(content.replace("[ ] Pending", "[-] Pending"));
    await act(async () => {
      await refresh();
    });
    expect(badge()?.textContent).toBe("1/1");
    expect(store.getState().selection).toEqual(selection);
    expect(store.getState().harness.liveCockpitSessionId).toBe(liveSession);
    expect(screen.getByRole("button", { name: "Plan" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("refreshes behind Plan, retains cached content after read failure, and updates behind Checklist", async () => {
    const { load, refresh } = setup();
    act(() => load(1, taskPath, phases(7)));
    expect(badge()?.textContent).toBe("7/12");
    readWorkspaceFileMock.mockResolvedValueOnce(phases(8));
    await act(async () => {
      await refresh();
    });
    expect(badge()?.textContent).toBe("8/12");
    expect(screen.getByRole("button", { name: "Plan" }).getAttribute("aria-pressed")).toBe("true");
    readWorkspaceFileMock.mockRejectedValueOnce(new Error("Temporary read failure"));
    await act(async () => {
      await refresh();
    });
    expect(badge()?.textContent).toBe("8/12");
    fireEvent.click(screen.getByRole("button", { name: /Checklist/ }));
    readWorkspaceFileMock.mockResolvedValueOnce(phases(12));
    await act(async () => {
      await refresh();
    });
    expect(badge()?.textContent).toBe("12/12");
    readWorkspaceFileMock.mockResolvedValueOnce("# Checklist\n## Phases\n");
    await act(async () => {
      await refresh();
    });
    expect(badge()).toBeNull();
    expect(screen.getByRole("button", { name: /Checklist/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("isolates live sessions, inactive updates, replacement tasks, and no live context", () => {
    const { store, load } = setup();
    act(() => {
      load(1, taskPath, phases(7));
      load(2, "/ws/T0002", phases(0, 3));
    });
    expect(badge()?.textContent).toBe("7/12");
    act(() => {
      store.dispatch(userLiveSessionChanged(2));
    });
    expect(badge()?.textContent).toBe("0/3");
    act(() => load(1, taskPath, phases(12)));
    expect(badge()?.textContent).toBe("0/3");
    act(() => {
      store.dispatch(sessionCleared(2));
    });
    expect(screen.queryByRole("button", { name: /Checklist/ })).toBeNull();
    act(() => load(2, "/ws/T0003", null));
    expect(badge()).toBeNull();
    act(() => load(2, "/ws/T0003", phases(1, 1)));
    expect(badge()?.textContent).toBe("1/1");
    act(() => {
      store.dispatch(userLiveSessionChanged(1));
    });
    expect(badge()?.textContent).toBe("12/12");
    act(() => {
      store.dispatch(userLiveSessionChanged(null));
    });
    expect(screen.queryByRole("button", { name: /Checklist/ })).toBeNull();
  });
});
