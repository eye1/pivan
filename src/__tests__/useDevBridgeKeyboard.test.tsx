import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { branchSnapshot } from "./factories/branchHealth";
import { openIndicatorDetails } from "./test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onDevBridgeCommand, type DevBridgeCommand } from "../services/devBridgeEvents";
import { useDevBridge } from "../hooks/useDevBridge";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import { getAboutInfo } from "../services/about";
import * as editorCommands from "../features/editor/commands";
import { selectActiveTabId } from "../features/editor/state/tabsSelectors";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import type { RootState } from "../store/store";
vi.mock("../services/about", () => ({ getAboutInfo: vi.fn() }));
vi.mock("../services/promptTemplates", () => ({ readBundledPromptTemplate: vi.fn() }));

const bridge = vi.hoisted(() => ({
  handler: null as ((command: DevBridgeCommand) => void) | null,
  report: vi.fn(),
  dispatch: vi.fn(),
  cockpitVisible: false,
  activeTabId: null as string | null,
  chartByDom: vi.fn(),
}));
vi.mock("echarts/core", () => ({ getInstanceByDom: bridge.chartByDom }));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async (handler) => {
    bridge.handler = handler;
    return vi.fn();
  }),
  reportDevBridgeResult: bridge.report,
}));
vi.mock("../store/hooks", () => ({
  useAppDispatch: () => bridge.dispatch,
  useAppSelector: (selector: (state: RootState) => unknown) => {
    if (selector === selectCockpitVisible) return bridge.cockpitVisible;
    if (selector === selectActiveTabId) return bridge.activeTabId;
    return undefined;
  },
  useAppStore: () => ({
    getState: () => ({ tabs: { byId: {} }, workspace: { summary: { root: "/fixture" } } }),
  }),
}));

async function command(payload: Record<string, unknown>) {
  bridge.report.mockClear();
  await act(async () => {
    bridge.handler!({ ...payload, requestId: "keyboard-test" } as DevBridgeCommand);
  });
  expect(bridge.report).toHaveBeenCalledTimes(1);
  expect(bridge.report.mock.calls[0][0]).toBe("keyboard-test");
  return bridge.report.mock.calls[0][1];
}

beforeEach(async () => {
  bridge.cockpitVisible = false;
  bridge.activeTabId = null;
  vi.spyOn(console, "warn");
  document.body.innerHTML =
    '<button class="target">First</button><button class="target">Second</button><button disabled>Disabled</button><div id="plain"></div><svg></svg>';
  renderHook(() => useDevBridge());
  await act(async () => {});
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("full bridge keyboard commands", () => {
  it("isolates synthetic preview Copy and restores the clipboard adapter", async () => {
    const request = {
      type: "edit-shortcuts-smoke",
      action: "copy-preview",
      expectedInstance: "fixture",
      expectedWorkspace: "/fixture",
    };
    vi.mocked(getAboutInfo).mockResolvedValue({
      buildMode: "development",
      devInstanceId: "fixture",
      workspaceRoot: "/fixture",
    } as Awaited<ReturnType<typeof getAboutInfo>>);
    vi.stubEnv("VITE_PIVAN_DISPOSABLE_DEV_START", "");
    try {
      expect(await command(request)).toMatchObject({ ok: false });
      vi.stubEnv("VITE_PIVAN_DISPOSABLE_DEV_START", "1");
      expect(await command({ ...request, expectedWorkspace: "/foreign" })).toMatchObject({
        ok: false,
      });
      document.body.innerHTML = '<div class="markdown-preview">Fixture preview</div>';
      const preview = document.querySelector(".markdown-preview")!;
      const range = document.createRange();
      range.selectNodeContents(preview);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
      preview.addEventListener("keydown", (event) => {
        expect(event).toMatchObject({ key: "c", metaKey: true });
        event.preventDefault();
        void navigator.clipboard.writeText("Fixture preview");
      });
      expect(await command(request)).toMatchObject({
        ok: true,
        clipboard: "Fixture preview",
        synthetic: true,
      });
      expect(Object.getOwnPropertyDescriptor(navigator, "clipboard")).toEqual(original);
    } finally {
      window.getSelection()?.removeAllRanges();
      vi.unstubAllEnvs();
    }
  });

  it("bounds development-only velocity chart actions to the expected instance and visible buckets", async () => {
    vi.mocked(getAboutInfo).mockResolvedValue({
      buildMode: "development",
      devInstanceId: "fixture",
    } as Awaited<ReturnType<typeof getAboutInfo>>);
    const payload = { type: "kanban-velocity-smoke", expectedInstance: "fixture" };
    vi.stubEnv("DEV", false);
    expect(await command(payload)).toMatchObject({ ok: false });
    vi.unstubAllEnvs();
    expect(await command({ ...payload, expectedInstance: "foreign" })).toMatchObject({ ok: false });
    expect(await command(payload)).toMatchObject({ ok: false });
    document.body.innerHTML =
      '<div class="kanban-velocity-echarts" data-velocity-mode="monthly"></div>' +
      '<button class="kanban-velocity-bucket-detail"></button>'.repeat(12);
    const dispatchAction = vi.fn();
    bridge.chartByDom.mockReturnValue({
      dispatchAction,
      getOption: () => ({ dataZoom: [{ startValue: 2, endValue: 8 }] }),
    });
    for (const zoom of [
      { startValue: -1, endValue: 8 },
      { startValue: 9, endValue: 8 },
      { startValue: 0, endValue: 12 },
    ])
      expect(await command({ ...payload, zoom })).toMatchObject({ ok: false });
    expect(await command({ ...payload, tooltipIndex: 12 })).toMatchObject({ ok: false });
    expect(dispatchAction).not.toHaveBeenCalled();
    expect(
      await command({ ...payload, zoom: { startValue: 2, endValue: 8 }, tooltipIndex: 8 }),
    ).toMatchObject({
      ok: true,
      mode: "monthly",
      dataZoom: [{ startValue: 2, endValue: 8 }],
    });
    expect(dispatchAction.mock.calls).toEqual([
      [{ type: "dataZoom", startValue: 2, endValue: 8 }],
      [{ type: "showTip", seriesIndex: 0, dataIndex: 8 }],
    ]);
  });
  it("dispatches only supported synthetic pointer events to a matching dev selector", async () => {
    const received = vi.fn();
    const target = document.querySelector(".target")!;
    target.addEventListener("pointerout", received);
    const payload = { type: "pointer-selector", selector: ".target", event: "pointerout" };
    expect(await command({ ...payload, event: "click" })).toMatchObject({ ok: false });
    expect(await command({ ...payload, selector: ".missing" })).toMatchObject({ ok: false });
    vi.stubEnv("DEV", false);
    expect(await command(payload)).toMatchObject({ ok: false });
    vi.unstubAllEnvs();
    expect(received).not.toHaveBeenCalled();
    expect(await command(payload)).toMatchObject({ ok: true });
    expect(received).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: "pointerout",
        pointerType: "mouse",
        isTrusted: false,
        bubbles: true,
      }),
    );
    for (const event of ["mouseover", "mouseout"]) {
      const listener = vi.fn();
      document.body.addEventListener(event, listener, { once: true });
      expect(await command({ ...payload, event })).toMatchObject({ ok: true, event });
      expect(listener).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ type: event, target, bubbles: true, isTrusted: false }),
      );
      expect(listener.mock.calls[0][0]).toBeInstanceOf(MouseEvent);
      expect(listener.mock.calls[0][0].constructor).toBe(MouseEvent);
    }
  });

  it("sends bounded synthetic mouse movement relative to the selected element", async () => {
    const target = document.querySelector<HTMLElement>(".target")!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
      left: 10,
      top: 20,
      width: 100,
      height: 50,
    } as DOMRect);
    const received = vi.fn();
    target.addEventListener("mousemove", received);
    const payload = { type: "pointer-selector", selector: ".target", event: "mousemove" };
    expect(await command({ ...payload, x: 101, y: 1 })).toMatchObject({ ok: false });
    expect(await command({ ...payload, x: 30, y: 5 })).toMatchObject({ ok: true });
    expect(received).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ clientX: 40, clientY: 25, isTrusted: false }),
    );
  });

  it("hit-tests a synthetic mouse press and reports whether it was handled", async () => {
    const target = document.querySelector<HTMLElement>(".target")!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
      left: 10,
      top: 20,
      width: 100,
      height: 50,
    } as DOMRect);
    const hit = vi.fn().mockReturnValue(target);
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hit });
    target.addEventListener("mousedown", (event) => event.preventDefault());
    const payload = {
      type: "pointer-selector",
      selector: ".target",
      event: "mousedown",
      x: 5,
      y: 8,
    };
    expect(await command(payload)).toMatchObject({ ok: true, defaultPrevented: true });
    expect(hit).toHaveBeenCalledWith(15, 28);
    hit.mockReturnValue(document.body);
    expect(await command(payload)).toMatchObject({ ok: false });
    Reflect.deleteProperty(document, "elementFromPoint");
  });

  it("reads selector geometry and computed spacing without interaction or state effects", async () => {
    const target = document.querySelector<HTMLElement>(".target")!;
    target.style.cssText = "padding: 6px 12px; font-size: 13px; row-gap: 4px";
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
      x: 10,
      y: 20,
      width: 300,
      height: 140,
    } as DOMRect);
    const events = vi.spyOn(target, "dispatchEvent");
    const focus = vi.spyOn(target, "focus");
    bridge.dispatch.mockClear();
    expect(await command({ type: "assert-selector", selector: ".target" })).toMatchObject({
      ok: true,
      bounds: { x: 10, y: 20, width: 300, height: 140 },
      style: {
        "padding-top": "6px",
        "padding-bottom": "6px",
        "padding-left": "12px",
        "padding-right": "12px",
        "font-size": "13px",
        "row-gap": "4px",
      },
    });
    expect(await command({ type: "assert-selector", selector: ".missing" })).toMatchObject({
      ok: false,
    });
    expect(events).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(bridge.dispatch).not.toHaveBeenCalled();
  });
  it("captures the actual current-report Copy owner and DOM without touching native clipboard", async () => {
    const clipboard = { writeText: vi.fn(), readText: vi.fn() };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
    vi.mocked(getAboutInfo).mockResolvedValue({
      buildMode: "development",
      devInstanceId: "fixture",
    } as Awaited<ReturnType<typeof getAboutInfo>>);
    render(<RemoteCiIndicator snapshot={branchSnapshot()} inFlight={false} lastError={null} />);
    expect(
      await command({ type: "protected-report-smoke", expectedInstance: "foreign" }),
    ).toMatchObject({ ok: false });
    expect(
      await command({ type: "protected-report-smoke", expectedInstance: "fixture" }),
    ).toMatchObject({ ok: false });
    openIndicatorDetails(screen.getByRole("status"));
    const result = await command({ type: "protected-report-smoke", expectedInstance: "fixture" });
    expect(result.ok).toBe(true);
    expect(result.clipboard).toContain("example/source · main · Failed");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].links).toEqual(["https://github.com/example/source/actions/runs/10"]);
    expect(navigator.clipboard).toBe(clipboard);
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(clipboard.readText).not.toHaveBeenCalled();
    vi.stubEnv("DEV", false);
    try {
      expect(
        await command({ type: "protected-report-smoke", expectedInstance: "fixture" }),
      ).toMatchObject({ ok: false });
    } finally {
      vi.unstubAllEnvs();
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });
  it("observes frames without DOM/application/window effects, refuses overlap, and cancels on teardown", async () => {
    const identity = {
      pid: 42,
      workspaceRoot: "/fixture",
      buildMode: "development",
      devInstanceId: "t1520",
      devPort: "15200",
      devBridgePort: "18200",
      commitSha: null,
    };
    vi.mocked(getAboutInfo).mockResolvedValue(identity as Awaited<ReturnType<typeof getAboutInfo>>);
    vi.useFakeTimers();
    const request = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(77);
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    const documentEvents = vi.spyOn(document, "dispatchEvent");
    const windowEvents = vi.spyOn(window, "dispatchEvent");
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    bridge.dispatch.mockClear();
    bridge.report.mockClear();
    const payload = {
      type: "get-rendering-status" as const,
      expectedIdentity: identity,
      sampleMs: 100,
    };
    try {
      await act(async () => bridge.handler!({ ...payload, requestId: "first" }));
      expect(request).toHaveBeenCalledOnce();
      expect(await command(payload)).toMatchObject({ ok: false, status: "busy" });
      bridge.report.mockClear();
      await act(async () => {
        cleanup();
      });
      expect(cancel).toHaveBeenCalledWith(77);
      expect(vi.getTimerCount()).toBe(0);
      expect(bridge.report).toHaveBeenCalledWith(
        "first",
        expect.objectContaining({ status: "cancelled", ok: false }),
      );
      expect(documentEvents).not.toHaveBeenCalled();
      expect(windowEvents).not.toHaveBeenCalled();
      expect(focus).not.toHaveBeenCalled();
      expect(bridge.dispatch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("refuses rendering probes in production full smoke without reading identity", async () => {
    vi.stubEnv("DEV", false);
    vi.mocked(getAboutInfo).mockClear();
    try {
      expect(await command({ type: "get-rendering-status" })).toMatchObject({
        ok: false,
        status: "unsupported",
      });
      expect(getAboutInfo).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("rejects production Git smoke and malformed fixture actions without effects", async () => {
    bridge.dispatch.mockClear();
    vi.stubEnv("DEV", false);
    expect(await command({ type: "git-background-smoke", action: "snapshot" })).toMatchObject({
      ok: false,
      error: "Git background smoke is development-only",
    });
    vi.unstubAllEnvs();
    for (const action of ["select", "unknown"]) {
      expect(await command({ type: "git-background-smoke", action })).toMatchObject({ ok: false });
    }
    expect(bridge.dispatch).not.toHaveBeenCalled();
  });
  it("observes bundled fixed-ID prompts without launching or changing state and fails closed", async () => {
    const template = {
      id: "epic-assistant" as const,
      content: "compiled",
      relativePath: "harness-prompts/epic-assistant.md",
      path: "pivan-bundled://harness-prompts/epic-assistant.md",
    };
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce(template);
    bridge.dispatch.mockClear();
    expect(await command({ type: "get-bundled-prompt", id: "epic-assistant" })).toMatchObject({
      ok: true,
      template,
    });
    expect(bridge.dispatch).not.toHaveBeenCalled();
    vi.mocked(readBundledPromptTemplate).mockRejectedValueOnce(
      new Error("Unknown Pivan bundled prompt"),
    );
    expect(await command({ type: "get-bundled-prompt", id: "../escape" })).toMatchObject({
      ok: false,
    });
    expect(bridge.dispatch).not.toHaveBeenCalled();
  });
  it("keeps one native subscription across fact changes while reading the latest committed snapshot", async () => {
    cleanup();
    vi.mocked(onDevBridgeCommand).mockClear();
    const openCockpit = vi.spyOn(editorCommands, "userOpenCockpit");
    const view = renderHook((kanbanVisible: boolean) => useDevBridge(kanbanVisible), {
      initialProps: false,
    });
    await act(async () => {});
    const handler = bridge.handler!;
    for (const [scenario, visible, tabId, kanbanVisible, shouldOpen] of [
      ["hidden", false, LIVE_COCKPIT_TAB_ID, false, true],
      ["file active", true, "fixture.md", false, true],
      ["Cockpit active", true, LIVE_COCKPIT_TAB_ID, false, false],
      ["Kanban covering Cockpit", true, LIVE_COCKPIT_TAB_ID, true, true],
    ] as const) {
      bridge.cockpitVisible = visible;
      bridge.activeTabId = tabId;
      view.rerender(kanbanVisible);
      openCockpit.mockClear();
      bridge.dispatch.mockClear();
      expect(await command({ type: "open-cockpit" }), scenario).toMatchObject({
        ok: true,
        cockpitVisible: true,
        cockpitActive: true,
      });
      if (shouldOpen) {
        expect(openCockpit, scenario).toHaveBeenCalledOnce();
        expect(bridge.dispatch, scenario).toHaveBeenCalledExactlyOnceWith(
          openCockpit.mock.results[0].value,
        );
      } else {
        expect(bridge.dispatch, scenario).not.toHaveBeenCalled();
      }
    }
    expect(bridge.handler).toBe(handler);
    expect(onDevBridgeCommand).toHaveBeenCalledOnce();
    view.unmount();
    bridge.report.mockClear();
    await act(async () =>
      handler({ type: "focus-selector", selector: ".target", requestId: "late" }),
    );
    expect(bridge.report).not.toHaveBeenCalled();
  });
  it("sets an explicitly available select value and refuses disabled or unknown options without effects", async () => {
    const select = document.createElement("select");
    select.id = "drive";
    select.innerHTML =
      '<option value="">Choose</option><option value="drive">Drive</option><option disabled value="unsafe">Unavailable</option>';
    document.body.append(select);
    const changed = vi.fn();
    select.addEventListener("change", changed);
    expect(
      await command({ type: "set-input-value", selector: "#drive", value: "drive" }),
    ).toMatchObject({ ok: true, value: "drive" });
    expect(select.value).toBe("drive");
    expect(changed).toHaveBeenCalledOnce();
    for (const value of ["unsafe", "unknown"]) {
      expect(await command({ type: "set-input-value", selector: "#drive", value })).toMatchObject({
        ok: false,
      });
      expect(select.value).toBe("drive");
    }
    select.disabled = true;
    expect(await command({ type: "set-input-value", selector: "#drive", value: "" })).toMatchObject(
      { ok: false },
    );
    expect(changed).toHaveBeenCalledOnce();
  });
  it("reports mixed synthetic image paste cancellation and actual draft value", async () => {
    vi.stubGlobal("ClipboardEvent", Event);
    const input = document.createElement("textarea");
    input.id = "paste";
    input.value = "existing draft";
    document.body.append(input);
    const pasted = vi.fn((event: ClipboardEvent) => {
      expect(event.clipboardData?.getData("text/plain")).toBe("clipboard prose");
      expect(event.clipboardData?.files[0].type).toBe("image/png");
      event.preventDefault();
    });
    input.addEventListener("paste", pasted);
    expect(
      await command({
        type: "paste-test-image",
        selector: "#paste",
        clipboardText: "clipboard prose",
      }),
    ).toMatchObject({
      ok: true,
      defaultPrevented: true,
      value: "existing draft",
    });
    expect(pasted).toHaveBeenCalledOnce();
    expect(input.value).toBe("existing draft");
    input.removeEventListener("paste", pasted);
    expect(await command({ type: "paste-test-image", selector: "#paste" })).toMatchObject({
      ok: true,
      defaultPrevented: false,
      value: "existing draft",
    });
  });
  it("optionally delivers synthetic wheel intent before scrolling and reports geometry", async () => {
    const target = document.querySelector<HTMLElement>("#plain")!;
    const wheel = vi.fn((event: WheelEvent) => {
      expect(event.deltaY).toBe(-120);
      expect(event.isTrusted).toBe(false);
      expect(target.scrollTop).toBe(0);
    });
    target.addEventListener("wheel", wheel);
    expect(
      await command({
        type: "scroll-selector",
        selector: "#plain",
        scrollTop: 40,
        wheelDeltaY: -120,
      }),
    ).toMatchObject({
      ok: true,
      scrollTop: 40,
      scrollHeight: 0,
      clientHeight: 0,
      syntheticWheel: true,
      documentVisibility: document.visibilityState,
    });
    expect(wheel).toHaveBeenCalledOnce();
    expect(await command({ type: "scroll-selector", selector: "#plain" })).toMatchObject({
      ok: true,
      scrollTop: 40,
      syntheticWheel: false,
    });
    expect(wheel).toHaveBeenCalledOnce();
    expect(
      await command({
        type: "scroll-selector",
        selector: "#plain",
        wheelDeltaY: "bad",
        scrollTop: 99,
      }),
    ).toMatchObject({ ok: false });
    expect(target.scrollTop).toBe(40);
  });

  it("observes real focus, defaults index to zero, and accepts already-focused targets", async () => {
    const payload = { type: "focus-selector", selector: ".target" };
    expect(await command(payload)).toMatchObject({ ok: true, focused: true, index: 0 });
    expect(document.activeElement).toBe(document.querySelector(".target"));
    expect(await command(payload)).toMatchObject({ ok: true, focused: true });
    expect(await command({ ...payload, index: 1 })).toMatchObject({ ok: true, index: 1 });
    expect(document.activeElement).toBe(document.querySelectorAll(".target")[1]);
  });

  it.each(["button:disabled", "#plain"])(
    "rejects failed focus on %s without modifying it",
    async (selector) => {
      expect(await command({ type: "focus-selector", selector })).toMatchObject({
        ok: false,
        error: "focus-selector focus did not land on target",
      });
      expect(document.querySelector(selector)?.hasAttribute("tabindex")).toBe(false);
    },
  );

  it("delivers synthetic bubbling cancelable Escape to the addressed target, without moving focus", async () => {
    const buttons = document.querySelectorAll<HTMLButtonElement>(".target");
    buttons[0].focus();
    const listener = vi.fn((event: KeyboardEvent) => {
      expect(event.target).toBe(buttons[1]);
      expect(event.key).toBe("Escape");
      expect(event.code).toBe("Escape");
      expect(event.bubbles).toBe(true);
      expect(event.cancelable).toBe(true);
      expect(event.isTrusted).toBe(false);
      event.preventDefault();
    });
    document.addEventListener("keydown", listener, { once: true });
    expect(
      await command({ type: "press-escape-selector", selector: ".target", index: 1 }),
    ).toMatchObject({
      ok: true,
      escapeDispatched: true,
      defaultPrevented: true,
      isTrusted: false,
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(buttons[0]);
  });

  it("delivers a synthetic Enter, with Option only when requested", async () => {
    const target = document.querySelectorAll<HTMLButtonElement>(".target")[0];
    const seen: Array<{ key: string; altKey: boolean; trusted: boolean }> = [];
    target.addEventListener("keydown", (event) =>
      seen.push({ key: event.key, altKey: event.altKey, trusted: event.isTrusted }),
    );
    expect(await command({ type: "press-enter-selector", selector: ".target" })).toMatchObject({
      ok: true,
      keyDispatched: "Enter",
      altKey: false,
      isTrusted: false,
    });
    expect(
      await command({ type: "press-enter-selector", selector: ".target", altKey: true }),
    ).toMatchObject({ ok: true, altKey: true });
    expect(seen).toEqual([
      { key: "Enter", altKey: false, trusted: false },
      { key: "Enter", altKey: true, trusted: false },
    ]);
    expect(
      await command({ type: "press-enter-selector", selector: ".target", altKey: "yes" }),
    ).toMatchObject({ ok: false, error: "press-enter-selector altKey must be boolean" });
    expect(await command({ type: "press-enter-selector", selector: ".missing" })).toMatchObject({
      ok: false,
    });
  });

  it("delivers only supported synthetic arrow keys to the requested target", async () => {
    const target = document.querySelectorAll<HTMLButtonElement>(".target")[1];
    const listener = vi.fn((event: KeyboardEvent) => {
      expect(event.key).toBe("ArrowDown");
      expect(event.isTrusted).toBe(false);
      event.preventDefault();
    });
    target.addEventListener("keydown", listener);
    expect(
      await command({
        type: "press-arrow-selector",
        selector: ".target",
        index: 1,
        key: "ArrowDown",
      }),
    ).toMatchObject({
      ok: true,
      keyDispatched: "ArrowDown",
      defaultPrevented: true,
      isTrusted: false,
    });
    expect(listener).toHaveBeenCalledOnce();
    expect(
      await command({ type: "press-arrow-selector", selector: ".target", key: "Enter" }),
    ).toMatchObject({ ok: false });
    expect(listener).toHaveBeenCalledOnce();
  });

  it("can require the addressed arrow target to be the actual active element", async () => {
    const buttons = document.querySelectorAll<HTMLButtonElement>(".target");
    buttons[0].focus();
    const request = {
      type: "press-arrow-selector",
      selector: ".target",
      index: 1,
      key: "ArrowDown",
      requireFocus: true,
    };
    expect(await command(request)).toMatchObject({
      ok: false,
      error: "press-arrow-selector target is not the active element",
    });
    buttons[1].focus();
    expect(await command(request)).toMatchObject({
      ok: true,
      keyDispatched: "ArrowDown",
      isTrusted: false,
    });
    expect(await command({ ...request, requireFocus: "yes" })).toMatchObject({
      ok: false,
      error: "press-arrow-selector requireFocus must be boolean",
    });
  });

  it("does not claim application handling when no listener acts", async () => {
    expect(await command({ type: "press-escape-selector", selector: "#plain" })).toMatchObject({
      ok: true,
      escapeDispatched: true,
      defaultPrevented: false,
      isTrusted: false,
    });
  });

  describe.each(["focus-selector", "press-escape-selector", "press-arrow-selector"])(
    "%s raw validation",
    (type) => {
      it.each([undefined, null, "", "  ", 42, {}, "[", ".missing", "svg"])(
        "rejects selector %j with a bounded command-specific error",
        async (selector) => {
          const result = await command({ type, selector });
          expect(result.ok).toBe(false);
          expect(result.error).toContain(type);
          expect(JSON.stringify(result).length).toBeLessThan(180);
        },
      );
      it.each([-1, 0.5, 2, null, "0", true, {}, 2 ** 32, 1e20])(
        "rejects index %j",
        async (index) => {
          const result = await command({ type, selector: ".target", index });
          expect(result.ok).toBe(false);
          expect(result.error).toContain(type);
        },
      );
    },
  );
});
