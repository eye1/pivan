import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "./test-utils";
import { previewStore as store, snapshot } from "./factories/toolLogPreview";
import { userOpenLogPreview } from "../features/editor/state/logPreviewThunks";
import {
  logPreviewOpened,
  logAutoRefreshChanged,
  logSnapshotReceived,
  userTabClosed,
  userTabActivated,
} from "../features/editor/state/tabsSlice";
import { LogPreview, LogPreviewToolbar } from "../features/editor/ui/LogPreview";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import { useAppSelector } from "../store/hooks";
import type { LogTailSnapshot } from "../shared/logTail";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../services/window", () => ({ isWindowDisplayed: async () => true }));
function PreviewHost() {
  const tab = useAppSelector(selectActiveTab);
  return tab?.kind === "log-preview" ? (
    <>
      <LogPreviewToolbar tab={tab} />
      <LogPreview key={tab.lifetime} tab={tab} />
    </>
  ) : (
    <div>No preview</div>
  );
}
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const resizeObservers: TestResizeObserver[] = [];
class TestResizeObserver implements ResizeObserver {
  constructor(private callback: ResizeObserverCallback) {
    resizeObservers.push(this);
  }
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  notify() {
    this.callback([], this);
  }
}
beforeEach(() => {
  resizeObservers.length = 0;
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  invoke.mockReset();
  invoke.mockImplementation(async (command: string) => {
    if (command !== "read_log_tail") throw new Error(`Unexpected IO: ${command}`);
    return snapshot();
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("log preview toolbar", () => {
  it("uses an icon Refresh and controlled labeled checkbox with one action per activation", () => {
    const result = store();
    result.dispatch(
      logPreviewOpened({ workspace: "/ws", lifetime: "toolbar", snapshot: snapshot() }),
    );
    function ToolbarHost() {
      const tab = useAppSelector(selectActiveTab);
      return tab?.kind === "log-preview" ? <LogPreviewToolbar tab={tab} /> : null;
    }
    const dispatch = vi.spyOn(result, "dispatch");
    renderWithProviders(<ToolbarHost />, { store: result });
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh).toHaveAttribute("title", "Refresh log");
    expect(refresh.textContent).toBe("↺");
    expect(refresh.querySelector('[aria-hidden="true"]')).toHaveTextContent("↺");
    fireEvent.click(refresh);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(selectActiveTab(result.getState())).toMatchObject({ refreshRequest: 1 });

    const checkbox = screen.getByRole("checkbox", { name: "Auto-refresh" });
    expect(checkbox).toBeChecked();
    fireEvent.click(screen.getByText("Auto-refresh"));
    expect(checkbox).not.toBeChecked();
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenLastCalledWith(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
    );
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(dispatch).toHaveBeenCalledTimes(3);
    expect(dispatch).toHaveBeenLastCalledWith(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: true }),
    );
    act(() =>
      result.dispatch(
        logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: true }),
      ),
    );
    expect(checkbox).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBe(checkbox);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("DOM-specific log preview behavior", () => {
  it("suspends on document hide, resumes once and does not pause on blur alone", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const result = store();
    result.dispatch(
      logPreviewOpened({ workspace: "/ws", lifetime: "visibility", snapshot: snapshot() }),
    );
    renderWithProviders(<PreviewHost />, { store: result });
    await act(flush);
    expect(invoke).toHaveBeenCalledTimes(1);
    fireEvent.blur(window);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(invoke).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBeChecked();
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(document, new Event("visibilitychange"));
    fireEvent.focus(window);
    await act(flush);
    expect(invoke).toHaveBeenCalledTimes(3);
  });
  it("renders an unavailable refresh without handing the file off", async () => {
    const result = store();
    result.dispatch(
      logPreviewOpened({ workspace: "/ws", lifetime: "permission", snapshot: snapshot() }),
    );
    result.dispatch(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
    );
    renderWithProviders(<PreviewHost />, { store: result });
    invoke.mockRejectedValue(new Error("permission denied"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(flush);
    expect(screen.getByRole("status")).toHaveTextContent("permission denied");
    expect(invoke).toHaveBeenCalledExactlyOnceWith("read_log_tail", {
      request: { workspace: "/ws", path: snapshot().path },
    });
  });
  it("disposes browser timers with a valid Window receiver on Off, hide and close", async () => {
    vi.useFakeTimers();
    const nativeCancel = window.clearTimeout;
    const cancel = vi.spyOn(window, "clearTimeout").mockImplementation(function (
      this: unknown,
      timer,
    ) {
      if (this !== undefined && this !== window)
        throw new TypeError("Can only call Window.clearTimeout on instances of Window");
      nativeCancel(timer);
    });
    try {
      const result = store();
      await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
      const rendered = renderWithProviders(<PreviewHost />, { store: result });
      const checkbox = screen.getByRole("checkbox", { name: "Auto-refresh" });
      expect(checkbox).toBeChecked();
      await act(flush);
      fireEvent.click(checkbox);
      expect(checkbox).not.toBeChecked();
      expect(cancel).toHaveBeenCalledTimes(1);
      fireEvent.click(checkbox);
      await act(flush);
      const id = result.getState().tabs.activeTabId!;
      await act(async () => result.dispatch(userTabActivated(null)));
      expect(cancel).toHaveBeenCalledTimes(2);
      await act(async () => {
        result.dispatch(userTabActivated(id));
        await flush();
      });
      await act(async () => result.dispatch(userTabClosed(id)));
      expect(cancel).toHaveBeenCalledTimes(3);
      rendered.unmount();
    } finally {
      cancel.mockRestore();
    }
  });
  it("preserves Follow and measured byte anchors without horizontal position across append, hide, eviction, truncation and recreation", async () => {
    const result = store();
    const lines = (from: number, to: number) =>
      Array.from(
        { length: to - from },
        (_, i) => `line ${String(i + from).padStart(2, "0")}\n`,
      ).join("");
    invoke.mockResolvedValue(snapshot(lines(0, 30)));
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    renderWithProviders(<PreviewHost />, { store: result });
    let viewport = screen.getByRole("region", { name: "Log text" });
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (!this.hasAttribute("data-log-offset")) return { top: 0, height: 0 } as DOMRect;
        const index = Array.from(this.parentElement?.children ?? []).indexOf(this);
        const top =
          (index === 0 ? 0 : 100 + index * 20) -
          (this.closest(".log-preview-viewport")?.scrollTop ?? 0);
        return { top, height: index === 0 ? 120 : 20 } as DOMRect;
      });
    const geometry = () =>
      Object.defineProperties(viewport, {
        clientHeight: { configurable: true, value: 100 },
        scrollHeight: {
          configurable: true,
          get: () => 100 + viewport.querySelectorAll("[data-log-offset]").length * 20,
        },
      });
    geometry();
    const refresh = async (next: LogTailSnapshot) => {
      invoke.mockResolvedValue(next);
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await act(flush);
    };
    await refresh(snapshot(lines(0, 35)));
    expect(viewport.scrollTop).toBe(viewport.scrollHeight);
    fireEvent.scroll(viewport, { target: { scrollTop: 200, scrollLeft: 27 } });
    await refresh(snapshot(lines(0, 40)));
    expect(viewport.scrollTop).toBe(200);
    expect(viewport.scrollLeft).toBe(0);
    const id = result.getState().tabs.activeTabId!;
    act(() => {
      result.dispatch(userTabActivated(null));
    });
    expect(result.getState().tabs.byId[id]).toMatchObject({
      view: { follow: false, anchorOffset: 40, scrollLeft: 0 },
    });
    act(() => {
      result.dispatch(userTabActivated(id));
    });
    viewport = screen.getByRole("region", { name: "Log text" });
    geometry();
    await refresh(snapshot(lines(0, 40)));
    expect(viewport.scrollTop).toBe(200);
    expect(viewport.scrollLeft).toBe(0);
    await refresh({ ...snapshot(lines(20, 50)), start: 160, size: 400, omittedPrefix: true });
    expect(viewport.scrollTop).toBe(0);
    expect(screen.getByText(/Follow remains Off/)).toBeTruthy();
    await refresh(snapshot("short\n"));
    expect(viewport.scrollTop).toBe(0);
    await refresh({ ...snapshot(lines(0, 40)), version: "device:replacement" });
    expect(viewport.scrollTop).toBe(0);
    expect(screen.getByText(/Follow remains Off/)).toBeTruthy();
    fireEvent.scroll(viewport, {
      target: { scrollTop: viewport.scrollHeight - viewport.clientHeight },
    });
    expect(screen.queryByText(/Follow remains Off/)).toBeNull();
    await refresh({ ...snapshot(lines(0, 45)), version: "device:replacement" });
    expect(viewport.scrollTop).toBe(viewport.scrollHeight);
    rect.mockRestore();
  });
  it("retains a UTF-8 logical line inside wrapped rows across refresh, reflow, clamping and observer disposal", async () => {
    const result = store();
    const text = "é\t  \n" + "/unbroken-path".repeat(20) + "\n\n  tail\n";
    let heights = [60, 100, 20, 20];
    let width = 300;
    const height = 40;
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (!this.hasAttribute("data-log-offset")) return { top: 0, height: 0 } as DOMRect;
        const index = Array.from(this.parentElement!.children).indexOf(this);
        const viewport = this.closest(".log-preview-viewport")!;
        return {
          top: heights.slice(0, index).reduce((a, b) => a + b, 0) - viewport.scrollTop,
          height: heights[index],
        } as DOMRect;
      });
    const dimensions = [
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width),
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height),
      vi
        .spyOn(HTMLElement.prototype, "scrollHeight", "get")
        .mockImplementation(() => heights.reduce((a, b) => a + b, 0)),
    ];
    invoke.mockResolvedValue(snapshot(text));
    await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
    result.dispatch(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
    );
    const rendered = renderWithProviders(<PreviewHost />, { store: result });
    const viewport = screen.getByRole("region", { name: "Log text" });
    expect(viewport.textContent).toBe(text);
    fireEvent.scroll(viewport, { target: { scrollTop: 95 } });
    heights = [120, 140, 20, 20];
    width = 150;
    fireEvent.scroll(viewport, { target: { scrollTop: 260 } });
    expect(viewport.scrollTop).toBe(155);
    act(() => resizeObservers.at(-1)!.notify());
    expect(viewport.scrollTop).toBe(155);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(flush);
    expect(viewport.scrollTop).toBe(155);
    const id = result.getState().tabs.activeTabId!;
    act(() => result.dispatch(userTabActivated(null)));
    expect(result.getState().tabs.byId[id]).toMatchObject({
      view: {
        follow: false,
        anchorOffset: new TextEncoder().encode("é\t  \n").length,
        withinLine: 35,
        scrollLeft: 0,
      },
    });
    const disposed = resizeObservers.at(-1)!;
    expect(disposed.disconnect).toHaveBeenCalledOnce();
    act(() => disposed.notify());
    act(() => result.dispatch(userTabActivated(id)));
    const revisited = screen.getByRole("region", { name: "Log text" });
    expect(revisited.scrollTop).toBe(155);
    heights = [20, 20, 20, 20];
    width = 800;
    act(() => resizeObservers.at(-1)!.notify());
    expect(revisited.scrollTop).toBe(39);
    act(() => result.dispatch(userTabActivated(null)));
    expect(result.getState().tabs.byId[id]).toMatchObject({
      view: { follow: false, withinLine: 19 },
    });
    act(() => result.dispatch(userTabActivated(id)));
    const restored = screen.getByRole("region", { name: "Log text" });
    fireEvent.scroll(restored, { target: { scrollTop: 40 } });
    heights = [100, 100, 20, 20];
    width = 200;
    act(() => resizeObservers.at(-1)!.notify());
    expect(restored.scrollTop).toBe(restored.scrollHeight);
    rendered.unmount();
    expect(result.getState().tabs.byId[id]).toMatchObject({ view: { follow: true } });
    rect.mockRestore();
    dimensions.forEach((mock) => mock.mockRestore());
  });
  it.each(["", "\n\n", " \t  \n\n é🙂\n", "x".repeat(65530)])(
    "preserves bounded log source text and UTF-8 line starts (case %#)",
    async (text) => {
      const result = store();
      invoke.mockResolvedValue(snapshot(text));
      await result.dispatch(userOpenLogPreview({ workspace: "/ws", path: snapshot().path }));
      result.dispatch(
        logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
      );
      renderWithProviders(<PreviewHost />, { store: result });
      const region = screen.getByRole("region", { name: "Log text" });
      expect(region.textContent).toBe(text);
      let offset = 0;
      for (const line of region.querySelectorAll<HTMLElement>("[data-log-offset]")) {
        expect(Number(line.dataset.logOffset)).toBe(offset);
        offset += new TextEncoder().encode(line.textContent!).length;
      }
      expect(offset).toBe(new TextEncoder().encode(text).length);
    },
  );
  it("shows only the last thousand lines, with an omitted-history notice", () => {
    const result = store();
    const tail = snapshot(Array.from({ length: 1500 }, (_, i) => `line ${i}\n`).join(""));
    result.dispatch(logPreviewOpened({ workspace: "/ws", lifetime: "bounded", snapshot: tail }));
    result.dispatch(
      logAutoRefreshChanged({ tabId: result.getState().tabs.activeTabId!, enabled: false }),
    );
    renderWithProviders(<PreviewHost />, { store: result });
    const region = screen.getByRole("region", { name: "Log text" });
    expect(region.querySelectorAll("[data-log-offset]")).toHaveLength(1000);
    expect(region.textContent?.startsWith("line 500\n")).toBe(true);
    expect(region.textContent?.endsWith("line 1499\n")).toBe(true);
    expect(screen.getByText(/earlier bytes\/lines omitted/)).toBeTruthy();
  });
  it("shows a changed canonical target as an empty rejected preview", () => {
    const result = store();
    result.dispatch(
      logPreviewOpened({ workspace: "/ws", lifetime: "target", snapshot: snapshot() }),
    );
    const tabId = result.getState().tabs.activeTabId!;
    result.dispatch(
      logSnapshotReceived({
        tabId,
        lifetime: "target",
        request: 0,
        automatic: true,
        snapshot: snapshot("retargeted", "/tmp/other-target"),
      }),
    );
    result.dispatch(logAutoRefreshChanged({ tabId, enabled: false }));
    renderWithProviders(<PreviewHost />, { store: result });
    expect(screen.getByText(/Canonical target changed/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Log text" }).textContent).toBe("");
  });
});
