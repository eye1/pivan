import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDocumentOperations,
  type DocumentIO,
  type DocumentState,
} from "../features/editor/application/documents";
import { documentIO } from "../features/editor/adapters/documentIO";
import type { OpenTab } from "../shared/editorTabs";
import { openFile } from "../features/editor/commands";
import { userTabActivated } from "../features/editor/state/tabsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makeWorkspaceSummary } from "./factories";

const transport = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: transport }));

function fixture() {
  const tabs: Record<string, OpenTab> = {};
  const files = new Map([
    ["/ws/a.md", "original"],
    ["/repos/p/a.md", "source text"],
  ]);
  const reads: { path: string; checkout?: string }[] = [];
  const external: string[] = [];
  const state: DocumentState = {
    tabs: () => tabs,
    catalog: () => [{ path: "/repos/p" }],
    openContext: () => ({ workspace: "/ws", current: () => true }),
    editRevision: () => 0,
    activate: vi.fn(),
    opened: (tab) => {
      tabs[tab.id] = tab;
    },
    recent: vi.fn(),
    saved: vi.fn(),
    refreshed: (updates) => {
      for (const tab of updates) tabs[tab.id] = tab;
    },
    loaded: vi.fn(),
    clearError: vi.fn(),
    reportError: vi.fn(),
  };
  const io: DocumentIO = {
    readText: async (path, checkout) => {
      reads.push({ path, checkout });
      if (!files.has(path)) throw new Error("missing");
      return files.get(path)!;
    },
    readImage: async (path, checkout) => {
      reads.push({ path, checkout });
      return "data:image/png;base64,fixture";
    },
    writeText: async (path, content) => {
      files.set(path, content);
    },
    openExternal: async (path) => {
      external.push(path);
    },
    openOutside: vi.fn(async () => false),
    noteSaved: vi.fn(),
    forgetSaved: vi.fn(),
  };
  return { tabs, files, reads, external, state, io, operations: createDocumentOperations(io) };
}

describe("framework-independent document operations", () => {
  it("opens app-owned bundled skill helpers read-only and rejects saves without touching custom skills", async () => {
    const f = fixture();
    const path = `/fixture/home/Library/Application Support/com.pivan.app/harness-skills/${"a".repeat(64)}/.agents/skills/task/task-state.md`;
    f.files.set(path, "bundled helper");
    await f.operations.open({ path, source: "project" }, f.state);
    const tab = Object.values(f.tabs)[0];
    expect(tab).toMatchObject({ path, isReadOnly: true, content: "bundled helper" });
    await f.operations.save({ tabId: tab.id, path, content: "must not write" }, f.state);
    expect(f.files.get(path)).toBe("bundled helper");
    expect(f.io.noteSaved).not.toHaveBeenCalled();
    const custom = "/ws/.agents/skills/custom/SKILL.md";
    f.files.set(custom, "optional custom");
    await f.operations.open({ path: custom, source: "project" }, f.state);
    expect(Object.values(f.tabs).find((value) => value.path === custom)?.isReadOnly).toBe(false);
  });

  it("routes catalog-known Sources, revisits identity and excludes event refresh", async () => {
    const f = fixture();
    const path = "/repos/p/a.md";
    await f.operations.open({ path, source: "project" }, f.state);
    const id = Object.keys(f.tabs)[0];
    expect(f.tabs[id]).toMatchObject({
      sourceCheckout: "/repos/p",
      content: "source text",
      isReadOnly: false,
    });
    f.files.set(path, "new source");
    await f.operations.refresh(undefined, f.state);
    expect(f.tabs[id].content).toBe("source text");
    await f.operations.open({ path, source: "project" }, f.state);
    expect(f.state.activate).toHaveBeenCalledWith(id);
    expect(Object.keys(f.tabs)).toEqual([id]);
    expect(f.tabs[id].content).toBe("new source");
    expect(f.reads).toEqual([
      { path, checkout: "/repos/p" },
      { path, checkout: "/repos/p" },
    ]);
    await f.operations.save({ tabId: id, path, content: "saved" }, f.state);
    expect(f.files.get(path)).toBe("saved");
    expect(f.io.noteSaved).not.toHaveBeenCalled();
  });
  it.each(["closed", "dirty", "saved"])(
    "rejects a pending refresh after the tab is %s",
    async (change) => {
      const f = fixture();
      const path = "/ws/a.md";
      await f.operations.open({ path, source: "project" }, f.state);
      const id = Object.keys(f.tabs)[0];
      let finish!: (text: string) => void;
      f.io.readText = () =>
        new Promise((resolve) => {
          finish = resolve;
        });
      const pending = f.operations.refresh(path, f.state);
      if (change === "closed") delete f.tabs[id];
      else if (change === "dirty")
        f.tabs[id] = { ...f.tabs[id], isDirty: true, content: "buffer snapshot" };
      else f.tabs[id] = { ...f.tabs[id], savedContent: "new save", content: "new save" };
      const expected = { ...f.tabs };
      finish("stale read");
      await pending;
      expect(f.tabs).toEqual(expected);
      expect(f.state.activate).not.toHaveBeenCalled();
    },
  );
  it("keeps image/read-only/system-open routing and missing-file errors", async () => {
    const f = fixture();
    await f.operations.open({ path: "/repos/p/image.png", source: "project" }, f.state);
    const image = Object.values(f.tabs)[0];
    expect(image).toMatchObject({
      isImage: true,
      isReadOnly: true,
      imageUrl: "data:image/png;base64,fixture",
      sourceCheckout: "/repos/p",
    });
    await f.operations.save({ tabId: image.id, path: image.path, content: "forbidden" }, f.state);
    expect(f.files.has(image.path)).toBe(false);
    await f.operations.open({ path: "/ws/archive.zip", source: "project" }, f.state);
    expect(f.external).toEqual(["/ws/archive.zip"]);
    expect(Object.keys(f.tabs)).toHaveLength(1);
    await f.operations.open({ path: "/ws/missing.md", source: "task-artifact" }, f.state);
    expect(f.state.reportError).toHaveBeenCalledWith(expect.any(Error), "open file /ws/missing.md");
    expect(Object.keys(f.tabs)).toHaveLength(1);
  });
  it("opens eligible outside files without a tab or recents and preserves noneligible errors", async () => {
    const f = fixture();
    f.io.openOutside = vi.fn(async (_workspace, path) => path === "/outside/a.md");
    await f.operations.open({ path: "/outside/a.md", source: "task-cockpit" }, f.state);
    expect(f.io.openOutside).toHaveBeenCalledWith("/ws", "/outside/a.md");
    expect(Object.keys(f.tabs)).toHaveLength(0);
    expect(f.state.recent).not.toHaveBeenCalled();
    expect(f.state.clearError).toHaveBeenCalled();
    await f.operations.open({ path: "/ws/missing.md", source: "project" }, f.state);
    expect(f.state.reportError).toHaveBeenCalledWith(expect.any(Error), "open file /ws/missing.md");
  });
  it("reports the actual external-launch failure and retains the tab state", async () => {
    const f = fixture();
    f.io.openOutside = vi.fn(async () => {
      throw new Error("no handler");
    });
    await f.operations.open({ path: "/outside/a.md", source: "project" }, f.state);
    expect(f.state.reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "no handler" }),
      "open file /outside/a.md",
    );
    expect(f.state.clearError).not.toHaveBeenCalled();
    expect(Object.keys(f.tabs)).toHaveLength(0);
  });
  it("does not hand off stale requests or failed Sources reads", async () => {
    const f = fixture();
    f.state.openContext = () => ({ workspace: "/ws", current: () => false });
    await f.operations.open({ path: "/outside/a.md", source: "project" }, f.state);
    expect(f.io.openOutside).not.toHaveBeenCalled();
    f.state.openContext = () => ({ workspace: "/ws", current: () => true });
    await f.operations.open({ path: "/repos/p/missing.md", source: "project" }, f.state);
    expect(f.io.openOutside).not.toHaveBeenCalled();
  });
  it("marks workspace saves before transport and clears the marker on failure", async () => {
    const f = fixture();
    await f.operations.open({ path: "/ws/a.md", source: "project" }, f.state);
    const tab = Object.values(f.tabs)[0];
    f.io.writeText = async () => {
      expect(f.io.noteSaved).toHaveBeenCalledWith(tab.path);
      throw new Error("denied");
    };
    await f.operations.save({ tabId: tab.id, path: tab.path, content: "unsaved" }, f.state);
    expect(f.state.saved).not.toHaveBeenCalled();
    expect(f.tabs[tab.id].savedContent).toBe("original");
    expect(f.io.forgetSaved).toHaveBeenCalledWith(tab.path);
    expect(f.state.reportError).toHaveBeenCalledWith(expect.any(Error), "save file /ws/a.md");
  });
});

describe.each(["capability double", "production adapter"])("DocumentIO contract: %s", (driver) => {
  beforeEach(() => {
    transport.mockReset();
  });
  it.each([undefined, "/repos/p"])(
    "round-trips text and errors with checkout %s",
    async (checkout) => {
      const f = fixture();
      const path = checkout ? "/repos/p/a.md" : "/ws/a.md";
      transport.mockImplementation(
        async (
          command: string,
          args: {
            path?: string;
            content?: string;
            request?: { operation: string; checkout: string; path: string; content?: string };
          },
        ) => {
          if (checkout) {
            expect(command).toBe("source_browser");
            expect(args.request?.checkout).toBe(checkout);
            const request = args.request!;
            if (request.operation === "read") return f.io.readText(request.path, request.checkout);
            if (request.operation === "write")
              return f.io.writeText(request.path, request.content!, request.checkout);
          } else {
            if (command === "read_workspace_file") return f.io.readText(args.path!);
            if (command === "write_workspace_file")
              return f.io.writeText(args.path!, args.content!);
          }
          throw new Error(`Unexpected command ${command}`);
        },
      );
      const io = driver === "production adapter" ? documentIO : f.io;
      expect(await io.readText(path, checkout)).toBe(checkout ? "source text" : "original");
      await io.writeText(path, "updated", checkout);
      expect(await io.readText(path, checkout)).toBe("updated");
      await expect(io.readText("/missing.txt", checkout)).rejects.toThrow("missing");
    },
  );
});

describe("outside handoff through the real file command", () => {
  function workspaceStore() {
    transport.mockReset();
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture" })));
    return store;
  }

  it.each(["/outside/example.md", "/outside/example.png"])(
    "uses the production adapter without opening an internal tab: %s",
    async (path) => {
      const store = workspaceStore();
      transport.mockImplementation(async (command: string) => {
        if (command === "read_workspace_file" || command === "read_workspace_asset_data_url") {
          throw new Error("outside");
        }
        if (command === "open_outside_preview_in_default_app") return true;
        throw new Error(`Unexpected native command: ${command}`);
      });
      await store.dispatch(openFile({ path, source: "task-cockpit" }));
      expect(
        transport.mock.calls.filter(([name]) => name === "open_outside_preview_in_default_app"),
      ).toEqual([
        ["open_outside_preview_in_default_app", { workspace: "/fixture", path, log: false }],
      ]);
      const state = store.getState();
      expect(Object.values(state.tabs.byId)).toHaveLength(0);
      expect(state.recents.entries).toHaveLength(0);
      expect(state.uiPrefs.workspaceError).toBeNull();
    },
  );

  it.each(["navigation", "abort"])("does not hand off after %s", async (cause) => {
    const store = workspaceStore();
    let rejectRead!: (reason: Error) => void;
    transport.mockImplementation((command: string) => {
      if (command !== "read_workspace_file")
        throw new Error(`Unexpected native command: ${command}`);
      return new Promise((_resolve, reject) => {
        rejectRead = reject;
      });
    });
    const pending = store.dispatch(
      openFile({
        path: "/outside/a.md",
        source: cause === "abort" ? "project" : "task-cockpit",
      }),
    );
    if (cause === "abort") pending.abort();
    else store.dispatch(userTabActivated(null));
    rejectRead(new Error("outside"));
    await pending;
    await Promise.resolve();
    expect(transport.mock.calls.map(([name]) => name)).toEqual(["read_workspace_file"]);
  });
});
