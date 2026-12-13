import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { previewStore, snapshot } from "./factories/toolLogPreview";
import { makeWorkspaceSummary } from "./factories/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { openFile } from "../features/editor/commands";
import { observeLogRefresh, wantsLogRefresh } from "../features/editor/application/logRefresh";
import { logSnapshot, publishLogSnapshot } from "../features/editor/state/logPreviewThunks";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import {
  logAutoRefreshChanged,
  logPreviewOpened,
  logRefreshCancelled,
  logRefreshRequested,
  userTabActivated,
  userTabClosed,
} from "../features/editor/state/tabsSlice";
import type { LogTailSnapshot } from "../shared/logTail";

const io = vi.hoisted(() => ({ readLogTail: vi.fn(), openOutsidePreviewInDefaultApp: vi.fn() }));
vi.mock("../services/workspace", async (load) => ({
  ...(await load<typeof import("../services/workspace")>()),
  ...io,
}));
const logPath = "/outside/build.log";
const rejected = { ...snapshot("", logPath), state: "rejected", message: "outside" } as const;
const open = (sourceCheckout?: string) =>
  openFile({ path: logPath, source: "project", sourceCheckout });
beforeEach(() => {
  io.readLogTail.mockReset().mockResolvedValue(rejected);
  io.openOutsidePreviewInDefaultApp.mockReset().mockResolvedValue(true);
});
afterEach(() => vi.useRealTimers());

function deferred<T>() {
  let finish!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { finish, fail, promise };
}

describe("explicit open and passive snapshot reads", () => {
  it("hands off a rejected explicit open once without a preview or recent entry", async () => {
    const store = previewStore();
    await store.dispatch(open()).unwrap();
    expect(io.openOutsidePreviewInDefaultApp).toHaveBeenCalledExactlyOnceWith("/ws", logPath, true);
    expect(store.getState().tabs.order).toEqual([]);
    expect(store.getState().recents.entries).toEqual([]);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("keeps rejected source checkout logs in the preview without a system handoff", async () => {
    const store = previewStore();
    await store.dispatch(open("/outside")).unwrap();
    expect(selectActiveTab(store.getState())).toMatchObject({
      kind: "log-preview",
      snapshot: rejected,
    });
    expect(io.openOutsidePreviewInDefaultApp).not.toHaveBeenCalled();
    expect(store.getState().recents.entries).toEqual([]);
  });

  it("does not start a system handoff after newer navigation", async () => {
    const store = previewStore();
    const read = deferred<LogTailSnapshot>();
    io.readLogTail.mockReturnValue(read.promise);
    const pending = store.dispatch(open());
    store.dispatch(userTabActivated(null));
    read.finish(rejected);
    await pending.unwrap();
    expect(io.readLogTail).toHaveBeenCalledExactlyOnceWith("/ws", logPath);
    expect(io.openOutsidePreviewInDefaultApp).not.toHaveBeenCalled();
    expect(store.getState().tabs.order).toEqual([]);
  });

  it.each([
    ["declined", false, null, 1],
    ["declined", true, null, 0],
    ["failed", false, "system app not available", 0],
    ["failed", true, null, 0],
  ] as const)("handles a %s handoff (superseded: %s)", async (outcome, stale, message, tabs) => {
    const store = previewStore();
    const started = deferred<void>();
    const handoff = deferred<boolean>();
    io.openOutsidePreviewInDefaultApp.mockImplementation(() => {
      started.finish();
      return handoff.promise;
    });
    const pending = store.dispatch(open());
    await started.promise;
    if (stale) store.dispatch(userTabActivated(null));
    if (outcome === "failed") handoff.fail(new Error("system app not available"));
    else handoff.finish(false);
    await pending.unwrap();
    expect(store.getState().tabs.order).toHaveLength(tabs);
    if (message) expect(store.getState().uiPrefs.workspaceError).toContain(message);
    else expect(store.getState().uiPrefs.workspaceError).toBeNull();
    expect(store.getState().recents.entries).toEqual([]);
  });

  it("never hands off a passive rejected or unavailable read", async () => {
    expect(await logSnapshot("/ws", logPath)).toEqual(rejected);
    expect(io.readLogTail).toHaveBeenCalledExactlyOnceWith("/ws", logPath);
    io.readLogTail.mockRejectedValue(new Error("permission denied"));
    expect(await logSnapshot("/ws", logPath)).toMatchObject({
      state: "unavailable",
      path: logPath,
      text: "",
      message: "Error: permission denied",
    });
    expect(io.openOutsidePreviewInDefaultApp).not.toHaveBeenCalled();
  });
});

function visiblePreview() {
  vi.useFakeTimers();
  const store = previewStore();
  store.dispatch(logPreviewOpened({ workspace: "/ws", lifetime: "preview", snapshot: snapshot() }));
  const active = () => selectActiveTab(store.getState());
  const tabId = active()!.id;
  const read = vi.fn<() => Promise<LogTailSnapshot>>().mockResolvedValue(snapshot("updated"));
  const windowDisplayed = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
  const visibilityFailed = vi.fn();
  const publish = vi.fn();
  let visible = true;
  const listeners = new Set<() => void>();
  const show = (next: boolean) => {
    visible = next;
    for (const listener of listeners) listener();
  };
  const start = () => {
    const tab = active();
    if (tab?.kind !== "log-preview") throw new Error("Expected preview");
    const owner = store.getState().workspace.summary;
    const request = { tabId, lifetime: tab.lifetime, request: tab.refreshRequest };
    return observeLogRefresh({
      key: tab.lifetime,
      automatic: tab.autoRefresh,
      shouldRead: wantsLogRefresh(tab),
      workspace: tab.workspace,
      selectedRoot: owner?.root,
      documentVisible: () => visible,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      windowDisplayed,
      visibilityFailed,
      read,
      publish: (value) => {
        publish(value);
        store.dispatch(
          publishLogSnapshot(
            { ...request, workspace: tab.workspace, automatic: tab.autoRefresh, snapshot: value },
            owner,
          ),
        );
      },
      cancelled: () => store.dispatch(logRefreshCancelled(request)),
      schedule: (callback, delay) => setTimeout(callback, delay),
      cancel: (timer) => clearTimeout(timer),
    });
  };
  return {
    store,
    active,
    tabId,
    read,
    windowDisplayed,
    visibilityFailed,
    publish,
    show,
    start,
    listeners,
  };
}
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe("visible refresh admission and serialization", () => {
  it("waits for native visibility, ignores disposed decisions and queued callbacks", async () => {
    const h = visiblePreview();
    const first = deferred<boolean>(),
      second = deferred<boolean>();
    h.windowDisplayed.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const stop = h.start()!;
    await advance();
    expect(h.read).not.toHaveBeenCalled();
    const lateListener = [...h.listeners][0];
    stop();
    const stopNext = h.start()!;
    lateListener();
    await advance();
    expect(h.windowDisplayed).toHaveBeenCalledTimes(1);
    first.finish(true);
    await advance();
    expect(h.windowDisplayed).toHaveBeenCalledTimes(2);
    second.finish(false);
    await advance();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.publish).not.toHaveBeenCalled();
    stopNext();
  });

  it("fails closed and reports a native visibility read failure only once", async () => {
    const h = visiblePreview();
    const error = new Error("visibility unavailable");
    h.windowDisplayed.mockRejectedValue(error);
    const stop = h.start()!;
    await advance(3000);
    expect(h.windowDisplayed).toHaveBeenCalledTimes(4);
    expect(h.read).not.toHaveBeenCalled();
    expect(h.visibilityFailed).toHaveBeenCalledExactlyOnceWith(error);
    stop();
  });

  it("waits through native-only hide, drops a result hidden during IO, then resumes without a DOM event", async () => {
    const h = visiblePreview();
    h.windowDisplayed.mockResolvedValue(false);
    const stop = h.start()!;
    await advance(3000);
    expect(h.read).not.toHaveBeenCalled();
    h.windowDisplayed.mockResolvedValueOnce(true);
    await advance(1000);
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(h.publish).not.toHaveBeenCalled();
    expect(h.active()).toMatchObject({ snapshot: snapshot() });
    h.windowDisplayed.mockResolvedValue(true);
    await advance(1000);
    expect(h.read).toHaveBeenCalledTimes(2);
    expect(h.active()).toMatchObject({ autoRefresh: true, snapshot: snapshot("updated") });
    stop();
  });

  it("serializes rapid hide/show around delayed reads and drops queued hidden IO", async () => {
    const h = visiblePreview();
    const first = deferred<LogTailSnapshot>();
    h.read.mockReturnValueOnce(first.promise);
    const stop = h.start()!;
    await advance(5000);
    expect(h.read).toHaveBeenCalledTimes(1);
    h.show(false);
    h.show(true);
    h.show(false);
    first.finish(snapshot("old"));
    await advance(5000);
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(h.publish).not.toHaveBeenCalled();
    h.show(true);
    h.show(true);
    await advance();
    expect(h.read).toHaveBeenCalledTimes(2);
    expect(h.active()).toMatchObject({ autoRefresh: true, snapshot: snapshot("updated") });
    stop();
    await advance(5000);
    expect(h.read).toHaveBeenCalledTimes(2);
  });

  it("keeps Off idle, serializes explicit generations and never replays a hidden request", async () => {
    const h = visiblePreview();
    h.store.dispatch(logAutoRefreshChanged({ tabId: h.tabId, enabled: false }));
    expect(h.start()).toBeUndefined();
    expect(h.listeners.size).toBe(0);
    const first = deferred<LogTailSnapshot>();
    h.read.mockReturnValueOnce(first.promise);
    const request = () => h.store.dispatch(logRefreshRequested(h.tabId));
    request();
    const stopFirst = h.start()!;
    await advance();
    request();
    stopFirst();
    const stopSecond = h.start()!;
    await advance();
    expect(h.read).toHaveBeenCalledTimes(1);
    first.finish(snapshot("superseded"));
    await advance(5000);
    expect(h.read).toHaveBeenCalledTimes(2);
    expect(h.publish).toHaveBeenCalledExactlyOnceWith(snapshot("updated"));
    stopSecond();
    h.show(false);
    request();
    const stopHidden = h.start()!;
    h.show(true);
    await advance(5000);
    expect(h.read).toHaveBeenCalledTimes(2);
    expect(h.active()).toMatchObject({
      autoRefresh: false,
      refreshSettled: 3,
      snapshot: snapshot("updated"),
    });
    stopHidden();
  });
});

describe("preview store publication", () => {
  it.each([
    "old lifetime",
    "hidden tab",
    "old generation",
    "cancelled",
    "automatic off",
    "owner changed",
    "owner returned",
  ])("discards a result from %s", (change) => {
    const h = visiblePreview();
    const { store, tabId } = h;
    const owner = store.getState().workspace.summary;
    store.dispatch(logRefreshRequested(tabId));
    if (change === "old lifetime") {
      store.dispatch(userTabClosed(tabId));
      store.dispatch(
        logPreviewOpened({ workspace: "/ws", lifetime: "reopened", snapshot: snapshot() }),
      );
    }
    if (change === "hidden tab") store.dispatch(userTabActivated(null));
    if (change === "old generation") store.dispatch(logRefreshRequested(tabId));
    if (change === "cancelled")
      store.dispatch(logRefreshCancelled({ tabId, lifetime: "preview", request: 1 }));
    if (change === "automatic off")
      store.dispatch(logAutoRefreshChanged({ tabId, enabled: false }));
    if (change.startsWith("owner"))
      store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    if (change === "owner returned")
      store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    const before = store.getState().tabs;
    store.dispatch(
      publishLogSnapshot(
        {
          tabId,
          lifetime: "preview",
          workspace: "/ws",
          request: 1,
          automatic: change === "automatic off",
          snapshot: snapshot("stale"),
        },
        owner,
      ),
    );
    expect(store.getState().tabs).toBe(before);
    expect(store.getState().tabs.byId[tabId]).toMatchObject({ snapshot: snapshot() });
  });

  it("distinguishes workspace and path pairs containing separator punctuation", () => {
    const store = previewStore();
    store.dispatch(
      logPreviewOpened({ workspace: "/ws:/x", lifetime: "a", snapshot: snapshot("a", "/y") }),
    );
    store.dispatch(
      logPreviewOpened({ workspace: "/ws", lifetime: "b", snapshot: snapshot("b", "/x:/y") }),
    );
    expect(store.getState().tabs.order).toHaveLength(2);
    expect(selectActiveTab(store.getState())).toMatchObject({
      workspace: "/ws",
      snapshot: { text: "b" },
    });
  });
});
