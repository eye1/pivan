import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { LiveLogPane } from "../features/editor/ui/LiveLogPane";
import { liveLogTab, retainedLogText } from "../features/editor/domain/liveLogs";
import type { LiveLogSnapshot } from "../shared/liveLogs";
const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
const tab = liveLogTab("/fixture", "/fixture/tmp/a.log")!;
const snapshot = (text: string, patch: Partial<LiveLogSnapshot> = {}): LiveLogSnapshot => ({
  status: "live",
  path: tab.path,
  text,
  omitted: false,
  size: text.length,
  offset: 0,
  version: "1:1",
  ...patch,
});
function mount(viewTab = tab) {
  const store = createTestStore();
  store.dispatch({ type: "workspace/workspaceLoaded", payload: { root: "/fixture", epics: [] } });
  return {
    ...render(
      <Provider store={store}>
        <LiveLogPane tab={viewTab} />
      </Provider>,
    ),
    store,
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  native.invoke.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function flush() {
  await act(async () => {});
}
async function tick() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
}
describe("bounded active live log lifetime", () => {
  it("refreshes an active pane in an occluded window without a focus request", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    native.invoke.mockResolvedValue(snapshot("background native tail"));
    mount();
    await flush();
    await tick();
    expect(screen.getByRole("region", { name: "Log content" }).textContent).toBe(
      "background native tail",
    );
    expect(native.invoke).toHaveBeenCalledTimes(2);
  });
  it("keeps pause and adjusts retained scrollback when older lines are evicted", async () => {
    native.invoke.mockResolvedValue(snapshot("one\ntwo\nthree\n"));
    mount();
    await flush();
    const viewport = screen.getByRole("region", { name: "Log content" });
    viewport.scrollTop = 100;
    fireEvent.scroll(viewport);
    viewport.scrollTop = 80;
    fireEvent.scroll(viewport);
    native.invoke.mockResolvedValue(snapshot("two\nthree\nfour\n", { offset: 4, omitted: true }));
    await tick();
    expect(viewport.scrollTop).toBe(62);
    expect(screen.getByRole("button", { name: "Follow" })).toBeTruthy();
    native.invoke.mockResolvedValue(snapshot("replacement", { version: "1:2" }));
    await tick();
    expect(viewport.scrollTop).toBe(0);
    expect(screen.getByRole("button", { name: "Follow" })).toBeTruthy();
  });
  it("serializes delayed reads, follows growth, pauses upward scroll and resumes", async () => {
    let resolve!: (value: LiveLogSnapshot) => void;
    native.invoke
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      )
      .mockResolvedValue(snapshot("one\ntwo"));
    const view = mount();
    await tick();
    await tick();
    expect(native.invoke).toHaveBeenCalledTimes(1);
    await act(async () => resolve(snapshot("one")));
    const viewport = screen.getByRole("region", { name: "Log content" });
    Object.defineProperty(viewport, "scrollHeight", { configurable: true, get: () => 900 });
    await tick();
    expect(viewport.scrollTop).toBe(900);
    viewport.scrollLeft = 31;
    viewport.scrollTop = 200;
    fireEvent.scroll(viewport);
    expect(screen.getByRole("button", { name: "Follow" })).toBeTruthy();
    native.invoke.mockResolvedValue(snapshot("one\ntwo\nthree"));
    await tick();
    expect(viewport.scrollTop).toBe(200);
    expect(viewport.scrollLeft).toBe(31);
    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    expect(viewport.scrollTop).toBe(900);
    view.unmount();
    await tick();
    expect(native.invoke).toHaveBeenCalledTimes(3);
  });
  it("clears missing/error data, recovers recreation and labels omissions", async () => {
    native.invoke.mockResolvedValue(snapshot("old"));
    mount();
    await flush();
    native.invoke.mockResolvedValue(snapshot("", { status: "missing" }));
    await tick();
    expect(screen.getByRole("region", { name: "Log content" }).textContent).toBe("");
    expect(screen.getByRole("status").textContent).toContain("Waiting for file");
    native.invoke.mockRejectedValue(new Error("denied"));
    await tick();
    expect(screen.getByRole("status").textContent).toContain("Unavailable");
    native.invoke.mockResolvedValue(snapshot("recreated", { version: "1:2", omitted: true }));
    await tick();
    expect(screen.getByRole("region", { name: "Log content" }).textContent).toBe("recreated");
    expect(screen.getByText(/Older content omitted/)).toBeTruthy();
    expect(
      retainedLogText(Array.from({ length: 2000 }, (_, i) => String(i)).join("\n")).text.split(
        "\n",
      ),
    ).toHaveLength(1000);
  });
  it("rejects late completion on close and workspace changes without further reads", async () => {
    let resolve!: (value: LiveLogSnapshot) => void;
    native.invoke.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const view = mount();
    await act(async () =>
      view.store.dispatch({
        type: "workspace/workspaceLoaded",
        payload: { root: "/other", epics: [] },
      }),
    );
    await act(async () => resolve(snapshot("never stale")));
    expect(screen.getByRole("region", { name: "Log content" }).textContent).toBe("");
    expect(screen.getByRole("status").textContent).toContain("Workspace changed");
    await tick();
    expect(native.invoke).toHaveBeenCalledTimes(1);
    view.unmount();
  });
  it("two identities cannot share snapshots; closing in-flight read is disposed", async () => {
    let resolve!: (value: LiveLogSnapshot) => void;
    native.invoke
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      )
      .mockResolvedValue(snapshot("second"));
    const view = mount();
    view.unmount();
    const next = mount(liveLogTab("/fixture", "/fixture/tmp/b.log")!);
    await flush();
    expect(native.invoke).toHaveBeenLastCalledWith("read_workspace_log_tail", {
      expectedWorkspace: "/fixture",
      path: "/fixture/tmp/b.log",
    });
    await act(async () => resolve(snapshot("first stale")));
    expect(screen.getByRole("region", { name: "Log content" }).textContent).toBe("second");
    next.unmount();
    await tick();
    expect(native.invoke).toHaveBeenCalledTimes(2);
  });
});
