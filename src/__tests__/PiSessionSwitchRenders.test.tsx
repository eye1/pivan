import { Profiler, useState } from "react";
import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useEditorKanban } from "../app/hooks/useEditorKanban";
import { tabOpened, userTabActivated } from "../features/editor/state/tabsSlice";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { KanbanCardView } from "../features/kanban/ui/KanbanCardView";
import {
  sessionConnected,
  sessionConnecting,
} from "../features/session-interaction/state/piRpcSlice";
import { piSessionStatusClass } from "../features/session-launch/domain/shellModel";
import { useEditorPiSessionLaunchActions } from "../features/session-launch/hooks/useEditorPiSessionLaunchActions";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { userCockpitShown } from "../store/slices/uiPrefsSlice";
import { EditorArea } from "../surfaces/EditorArea";
import { PiSessionShellProvider, PiSessionsSidebarPane } from "../surfaces/PiSessionPanel";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeProjectFileTab,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

const { mountPanel } = vi.hoisted(() => ({ mountPanel: vi.fn((id: string) => id) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: ({ sessionId }: { sessionId: string }) => {
    const [transcript] = useState(() => mountPanel(sessionId));
    return <p>{transcript}</p>;
  },
}));
vi.mock("../features/editor/ui/TabEditorPane", () => ({ TabEditorPane: () => null }));
vi.mock("../features/cockpit/ui/TaskCockpitPane", async () => ({
  TaskCockpitPane: (await import("../features/session-launch/ui/PiSessionShellPresentation"))
    .PiSessionHarnessDock,
}));
vi.mock("../features/session-launch/domain/shellModel", async (original) => {
  const actual = await original<typeof import("../features/session-launch/domain/shellModel")>();
  return { ...actual, piSessionStatusClass: vi.fn(actual.piSessionStatusClass) };
});
vi.mock("../features/session-launch/hooks/useEditorPiSessionLaunchActions", async (original) => {
  const actual =
    await original<
      typeof import("../features/session-launch/hooks/useEditorPiSessionLaunchActions")
    >();
  return {
    ...actual,
    useEditorPiSessionLaunchActions: vi.fn(actual.useEditorPiSessionLaunchActions),
  };
});

function Editor() {
  const kanban = useEditorKanban();
  return <EditorArea kanban={kanban} />;
}

function setup() {
  const store = createTestStore();
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 20, rpcSessionId: "dispatcher" }));
  store.dispatch(sessionConnecting("dispatcher"));
  store.dispatch(sessionConnected("dispatcher"));
  const names = ["Alpha", "Beta", "Gamma"];
  const tasks = names.map((label, index) => {
    const cockpitSessionId = index + 10;
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: label, label }));
    store.dispatch(sessionConnecting(label));
    const metadata = makeKanbanMetadata();
    return makeTaskSummary({
      id: `T000${index + 1}`,
      path: `/fixture/T000${index + 1}`,
      kanban: {
        ...metadata,
        scheduler: { ...metadata.scheduler!, piSession: "dispatcher cockpit:20" },
      },
    });
  });
  store.dispatch(userLiveSessionChanged(10));
  store.dispatch(userCockpitShown());
  store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));

  const cardCommits = vi.fn();
  const cards = deriveKanbanCards(makePivanWorkspaceWithTasks(tasks).epics);
  renderWithProviders(
    <PiSessionShellProvider>
      <PiSessionsSidebarPane />
      <Editor />
      {cards.map((card) => (
        <Profiler key={card.task.path} id={card.task.id} onRender={cardCommits}>
          <KanbanCardView
            card={card}
            selected={false}
            onShowDetails={() => undefined}
            onStartDispatcher={() => undefined}
          />
        </Profiler>
      ))}
    </PiSessionShellProvider>,
    { store },
  );
  expect(screen.getAllByRole("button", { name: /Open Cockpit Session/ })).toHaveLength(3);
  expect(screen.getByRole("tab", { name: /Alpha/, selected: true })).toBeVisible();
  cardCommits.mockClear();
  mountPanel.mockClear();
  vi.mocked(piSessionStatusClass).mockClear();
  vi.mocked(useEditorPiSessionLaunchActions).mockClear();
  return { cardCommits, store };
}

function sidebarRowRenders() {
  return vi.mocked(piSessionStatusClass).mock.calls.filter(([status]) => status === "connecting")
    .length;
}

describe("session and workspace switching render cost", () => {
  it("only renders the two sidebar rows whose selection changes, not editor chrome or card buttons", () => {
    const { cardCommits } = setup();
    fireEvent.click(screen.getByRole("tab", { name: /Beta/ }));
    expect(screen.getByRole("tab", { name: /Beta/, selected: true })).toBeVisible();
    expect({
      rowRenders: sidebarRowRenders(),
      editorRenders: vi.mocked(useEditorPiSessionLaunchActions).mock.calls.length,
      cardCommits: cardCommits.mock.calls.length,
      panelMounts: mountPanel.mock.calls.length,
    }).toEqual({ rowRenders: 2, editorRenders: 0, cardCommits: 0, panelMounts: 0 });
  });

  it("keeps sidebar rows, card buttons and harness mounts stable across Cockpit, Kanban and editor navigation", () => {
    const { cardCommits, store } = setup();
    const cockpit = screen.getByRole("button", { name: "Open live cockpit" });
    const kanban = screen.getByRole("button", { name: "Open Kanban board" });
    fireEvent.click(kanban);
    expect(kanban).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(cockpit);
    expect(cockpit).toHaveAttribute("aria-pressed", "true");
    const expected = { rowRenders: 0, cardCommits: 0, panelMounts: 0 };
    const counts = () => ({
      rowRenders: sidebarRowRenders(),
      cardCommits: cardCommits.mock.calls.length,
      panelMounts: mountPanel.mock.calls.length,
    });
    const cockpitKanban = counts();
    act(() => store.dispatch(tabOpened(makeProjectFileTab({ path: "/fixture/editor.md" }))));
    expect(cockpit).toHaveAttribute("aria-pressed", "false");
    expect({ cockpitKanban, includingEditor: counts() }).toEqual({
      cockpitKanban: expected,
      includingEditor: expected,
    });
  });
});
