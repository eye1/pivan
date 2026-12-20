import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { PiReadFileReference } from "../features/session-interaction/ui/PiReadFileReference";
import { saveTabContent } from "../features/editor/commands";
import { tabOpened, userTabClosed } from "../features/editor/state/tabsSlice";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import { renderWithProviders } from "./test-utils";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { MIN_LARGEST_FILE_READ_BYTES } from "../features/cockpit/domain/fileReadCutoff";
import type { SourceCheckout } from "../services/sourceBrowser";

const transport = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: transport }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => ({ openPiSession: vi.fn(), tabs: [] }),
}));

beforeEach(() => {
  transport.mockReset();
  transport.mockImplementation(async (command: string, args: { path: string }) => {
    if (command === "read_workspace_file") return `disk:${args.path}`;
    throw new Error(`Unexpected native effect: ${command}`);
  });
});
afterEach(cleanup);

function read(path: string, ts: number): PiRpcActivityEntry {
  return {
    type: "tool-result",
    toolUseId: `read-${ts}`,
    toolName: "read",
    filePath: path,
    content: "",
    isError: false,
    readSize: {
      lines: 10,
      chars: MIN_LARGEST_FILE_READ_BYTES,
      bytes: MIN_LARGEST_FILE_READ_BYTES,
      label: "read",
    },
    ts,
  };
}
function renderCockpit(activityLog: PiRpcActivityEntry[], catalog: SourceCheckout[] = []) {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    workspace: { ...defaults.workspace, summary: makeWorkspaceSummary({ root: "/ws/" }) },
    sourceBrowser: { ...sourceBrowserSlice.getInitialState(), catalog },
    harness: {
      ...defaults.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1" },
    },
    piRpc: {
      ...defaults.piRpc,
      sessions: {
        "rpc-1": {
          sessionId: "rpc-1",
          isConnected: true,
          isRunning: false,
          status: "idle",
          activeQuestion: null,
          error: null,
          activityLog,
        },
      },
    },
  });
  store.dispatch(sessionsSlice.actions.sessionCreated(1));
  renderWithProviders(<TaskCockpitPane />, { store });
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  return store;
}

it.each([
  ["src/inside.ts", "project-file", false],
  ["/ws/./src/inside.ts", "project-file", false],
  ["/ws-sibling/outside.ts", "task-artifact", true],
  ["/ws/../repositories/outside.ts", "task-artifact", true],
  ["../repositories/outside.ts", "task-artifact", true],
] as const)(
  "read-widget routing for %s preserves workspace intent only",
  async (path, kind, isReadOnly) => {
    const store = renderCockpit([read(path, 1001)]);
    fireEvent.click(
      document.querySelector(".task-cockpit-largest-files-widget .cockpit-read-file-open-button")!,
    );
    await waitFor(() =>
      expect(Object.values(store.getState().tabs.byId)).toEqual([
        expect.objectContaining({ path, kind, isReadOnly }),
      ]),
    );
  },
);

it.each([false, true])(
  "both repository read widgets and Pi links preserve dirty Sources and readonly saves (catalog=%s)",
  async (catalogLoaded) => {
    const checkout: SourceCheckout = {
      path: "/canonical repositories/pivan",
      repository: "pivan",
      name: "pivan",
      kind: "primary",
    };
    const path = `${checkout.path}/docs/overview.md`;
    const contextPath = `${checkout.path}/.agents/skills/example/SKILL.md`;
    const store = renderCockpit(
      [
        read(path, 1001),
        { type: "tool-use", id: "read-1003", name: "read", input: { path: contextPath }, ts: 1002 },
        read(contextPath, 1003),
      ],
      catalogLoaded ? [checkout] : [],
    );
    const dirtyTab = {
      id: `project:${path}`,
      path,
      name: "overview.md",
      content: "unsaved project buffer",
      savedContent: "older disk",
      isDirty: true,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
      sourceCheckout: checkout.path,
    };
    act(() => {
      store.dispatch(tabOpened(dirtyTab));
    });
    renderWithProviders(<PiReadFileReference filePath={path} />, { store });
    const buttons = [
      document.querySelector(".task-cockpit-largest-files-widget .cockpit-read-file-name")!,
      document.querySelector(".task-cockpit-skills-widget .cockpit-read-file-path")!,
      screen.getByRole("button", { name: "Open read file" }),
    ];
    expect(buttons[0], "Largest files read row").not.toBeNull();
    expect(buttons[1], "Context files read row").not.toBeNull();
    for (const [index, button] of buttons.entries()) {
      const inspectedPath = index === 1 ? contextPath : path;
      fireEvent.click(button);
      const id = `task-cockpit:${inspectedPath}`;
      await waitFor(() =>
        expect(store.getState().tabs.byId[id]).toMatchObject({
          path: inspectedPath,
          kind: "task-artifact",
          content: `disk:${inspectedPath}`,
          isReadOnly: true,
          isDirty: false,
          sourceCheckout: undefined,
        }),
      );
      await store.dispatch(
        saveTabContent({ tabId: id, path: inspectedPath, content: "forbidden save" }),
      );
      expect(transport.mock.calls.map(([command]) => command)).not.toContain(
        "write_workspace_file",
      );
      expect(transport.mock.calls.map(([command]) => command)).not.toContain("source_browser");
      expect(store.getState().tabs.byId[dirtyTab.id]).toEqual(dirtyTab);
      expect(store.getState().recents.entries).toHaveLength(0);
      expect(transport).toHaveBeenCalledWith("read_workspace_file", { path: inspectedPath });
      act(() => {
        store.dispatch(userTabClosed(id));
      });
    }
  },
);
