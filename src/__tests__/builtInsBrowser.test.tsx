import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BuiltInsPanel } from "../features/workspace/ui/BuiltInsPanel";
import { TabEditorPane } from "../features/editor/ui/TabEditorPane";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { resolveTabMarkdownMode } from "../features/editor/domain/tabView";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import {
  tabOpened,
  tabContentDirtied,
  userTabActivated,
  userTabClosed,
  userOpenEditor,
  tabMarkdownModeChanged,
} from "../features/editor/state/tabsSlice";
import {
  openBuiltInAsset,
  openFile,
  openFileWithSystemApp,
  refreshActiveTab,
  refreshOpenCleanTabsFromDisk,
  saveTabContent,
} from "../features/editor/commands";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories";
import { renderWithProviders } from "./test-utils";
import type { BuiltInAsset } from "../shared/builtInAssets";
import { filesSubtabChanged } from "../store/slices/uiPrefsSlice";

const transport = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: transport.invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
// Only the native boundary and imperative Monaco view are replaced.
vi.mock("@monaco-editor/react", () => ({
  default: (props: { defaultValue: string; options: { readOnly: boolean } }) => (
    <textarea
      aria-label="Document buffer"
      defaultValue={props.defaultValue}
      readOnly={props.options.readOnly}
    />
  ),
}));
const assets: BuiltInAsset[] = [
  {
    key: "pivan-bundled://harness-skills/.agents/skills/clean-code/SKILL.md",
    category: "skill",
    relativePath: "clean-code/SKILL.md",
  },
  {
    key: "pivan-bundled://harness-skills/.agents/skills/rh-task/task-state.md",
    category: "skill",
    relativePath: "rh-task/task-state.md",
  },
  {
    key: "pivan-bundled://harness-prompts/kanban-dispatcher.md",
    category: "prompt",
    relativePath: "kanban-dispatcher.md",
  },
];
const corpus = assets.map((asset) => ({
  asset,
  content: readFileSync(
    `src-tauri/${asset.category === "skill" ? "harness-skills/.agents/skills" : "harness-prompts"}/${asset.relativePath}`,
    "utf8",
  ),
}));
function ConnectedEditor() {
  const tab = useAppSelector(selectActiveTab);
  return tab ? <TabEditorPane key={tab.id} tab={tab} markdownMode="source" /> : null;
}
function ConnectedMarkdownEditor() {
  const dispatch = useAppDispatch();
  const tab = useAppSelector(selectActiveTab);
  const mode = useAppSelector((state) =>
    tab
      ? resolveTabMarkdownMode(tab, state.tabs.markdownModeByTabId, state.tabs.markdownModeByPath)
      : "preview",
  );
  return tab ? (
    <>
      {(["source", "preview"] as const).map((value) => (
        <button
          key={value}
          onClick={() => dispatch(tabMarkdownModeChanged({ tabId: tab.id, mode: value }))}
        >
          {value}
        </button>
      ))}
      <TabEditorPane key={tab.id} tab={tab} markdownMode={mode} />
    </>
  ) : null;
}

beforeEach(() => {
  transport.invoke.mockReset();
  transport.invoke.mockImplementation(async (command: string, args?: { key: string }) => {
    if (command === "list_built_in_assets") return assets;
    if (command === "read_built_in_asset") {
      const result = corpus.find(({ asset }) => asset.key === args?.key);
      if (!result) throw new Error("Unknown built-in asset");
      return result;
    }
    throw new Error(`Unexpected native command: ${command}`);
  });
});
afterEach(cleanup);

it("uses normal Markdown preview by default, keeps Source read-only and never routes built-in links/images to disk", async () => {
  const store = createTestStore();
  const content =
    "---\nname: fixture\ndescription: internal metadata\n---\n# Built-in preview\n\n**Readable text** and {{literalToken}}.\n\n[Relative helper](../helper.md)\n\n![No disk image](../private.png)";
  transport.invoke.mockResolvedValueOnce({ asset: assets[0], content });
  await store.dispatch(openBuiltInAsset(assets[0].key));
  renderWithProviders(<ConnectedMarkdownEditor />, { store });
  expect(screen.getByRole("heading", { name: "Built-in preview" })).toBeVisible();
  expect(screen.getByText("Readable text").tagName).toBe("STRONG");
  expect(screen.queryByText(/internal metadata/)).toBeNull();
  expect(screen.getByText(/literalToken/)).toBeVisible();
  expect(screen.getByText("Read-only")).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Relative helper" }));
  expect(screen.getByText("No disk image")).toBeVisible();
  expect(transport.invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "source" }));
  expect(screen.getByRole("textbox")).toHaveValue(content);
  expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
  fireEvent.click(screen.getByRole("button", { name: "preview" }));
  expect(screen.getByRole("heading", { name: "Built-in preview" })).toBeVisible();
  await act(async () => {
    await store.dispatch(openBuiltInAsset(assets[0].key));
  });
  expect(Object.keys(store.getState().tabs.byId)).toHaveLength(1);
  expect(store.getState().tabs.markdownModeByTabId[store.getState().tabs.activeTabId!]).toBe(
    "preview",
  );
  expect(transport.invoke).toHaveBeenCalledTimes(1);
});

it("opens full literal skill/helper/template source, reuses immutable identity and preserves dirty physical tabs", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture" })));
  for (const sourceCheckout of [undefined, "/source"]) {
    const path = sourceCheckout ? "/source/dirty.txt" : "/fixture/dirty.txt";
    store.dispatch(
      tabOpened({
        id: path,
        path,
        sourceCheckout,
        name: "dirty.txt",
        kind: "project-file",
        content: "unsaved",
        savedContent: "original",
        isDirty: true,
        language: "text",
        isMarkdown: false,
        isReadOnly: false,
        isImage: false,
        imageUrl: null,
      }),
    );
    store.dispatch(tabContentDirtied({ tabId: path }));
  }
  const before = store.getState();
  renderWithProviders(
    <>
      <BuiltInsPanel visible />
      <ConnectedEditor />
    </>,
    { store },
  );
  await screen.findByText("Skills");
  expect(Object.keys(store.getState().tabs.byId)).toHaveLength(2);
  // Disclosure/visit is not document intent.
  fireEvent.click(screen.getByText("clean-code"));
  fireEvent.click(screen.getByText("rh-task"));
  for (const { asset, content } of corpus) {
    fireEvent.click(screen.getByRole("button", { name: asset.relativePath.split("/").pop() }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Document buffer" })).toHaveValue(content),
    );
    expect(screen.getByText("Read-only")).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    const id = store.getState().tabs.activeTabId!;
    await act(async () => {
      await store.dispatch(saveTabContent({ tabId: id, path: asset.key, content: "corrupt" }));
      await store.dispatch(refreshActiveTab());
      await store.dispatch(refreshOpenCleanTabsFromDisk());
      await store.dispatch(openFile({ path: asset.key, source: "project" }));
      await store.dispatch(openFileWithSystemApp({ path: asset.key }));
      await store.dispatch(openBuiltInAsset(asset.key));
    });
    expect(store.getState().tabs.byId[id].content).toBe(content);
  }
  expect(corpus[2].content).toContain("{{");
  expect(Object.keys(store.getState().tabs.byId)).toHaveLength(5);
  expect(store.getState().recents).toEqual(before.recents);
  expect(store.getState().selection).toEqual(before.selection);
  expect(store.getState().sourceBrowser).toEqual(before.sourceBrowser);
  expect(store.getState().tabs.byId["/fixture/dirty.txt"]).toEqual(
    before.tabs.byId["/fixture/dirty.txt"],
  );
  expect(store.getState().tabs.byId["/source/dirty.txt"]).toEqual(
    before.tabs.byId["/source/dirty.txt"],
  );
  expect(
    transport.invoke.mock.calls.every(([command]) =>
      ["list_built_in_assets", "read_built_in_asset"].includes(command),
    ),
  ).toBe(true);
  act(() => {
    store.dispatch(userTabActivated("/fixture/dirty.txt"));
    store.dispatch(userTabClosed("/fixture/dirty.txt"));
    store.dispatch(userOpenEditor());
  });
  expect(store.getState().tabs.byId[store.getState().tabs.activeTabId!].kind).toBe("built-in");
});

it("shows acquisition errors with retry, never an empty-success corpus", async () => {
  transport.invoke.mockRejectedValueOnce(new Error("unavailable"));
  renderWithProviders(<BuiltInsPanel visible />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load built-ins");
  expect(screen.queryByText("No built-ins available.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Skills")).toBeVisible();
});

it.each(["editor", "files", "workspace", "abort"])(
  "rejects unknown reads without physical fallback and obsolete %s results",
  async (change) => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture" })));
    await store.dispatch(openBuiltInAsset("../unknown"));
    expect(store.getState().uiPrefs.workspaceError).toContain("Unknown built-in");
    expect(Object.keys(store.getState().tabs.byId)).toHaveLength(0);
    let finish!: (value: unknown) => void;
    transport.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = store.dispatch(openBuiltInAsset(assets[0].key));
    if (change === "editor") store.dispatch(userTabActivated(null));
    if (change === "files") {
      store.dispatch(filesSubtabChanged("workspace"));
      store.dispatch(filesSubtabChanged("built-ins"));
    }
    if (change === "workspace")
      store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    if (change === "abort") pending.abort();
    finish(corpus[0]);
    await pending;
    expect(Object.keys(store.getState().tabs.byId)).toHaveLength(0);
    expect(transport.invoke.mock.calls.map(([command]) => command)).toEqual([
      "read_built_in_asset",
      "read_built_in_asset",
    ]);
  },
);
