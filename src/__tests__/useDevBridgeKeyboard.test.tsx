import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onDevBridgeCommand, type DevBridgeCommand } from "../services/devBridgeEvents";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import { useDevBridge } from "../hooks/useDevBridge";

const bridge = vi.hoisted(() => ({
  handler: null as ((command: DevBridgeCommand) => void) | null,
  report: vi.fn(),
  dispatch: vi.fn(),
  visible: false,
}));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async (handler) => {
    bridge.handler = handler;
    return vi.fn();
  }),
  reportDevBridgeResult: bridge.report,
}));
vi.mock("../store/hooks", () => ({
  useAppDispatch: () => bridge.dispatch,
  useAppSelector: (selector: unknown) =>
    selector === selectCockpitVisible ? bridge.visible : undefined,
}));

async function command(payload: Record<string, unknown>) {
  bridge.report.mockClear();
  await act(async () => {
    bridge.handler!({ ...payload, requestId: "keyboard-test" } as DevBridgeCommand);
  });
  await waitFor(() => expect(bridge.report).toHaveBeenCalledTimes(1));
  expect(bridge.report.mock.calls[0][0]).toBe("keyboard-test");
  return bridge.report.mock.calls[0][1];
}

beforeEach(async () => {
  bridge.visible = false;
  bridge.dispatch.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  document.body.innerHTML =
    '<button class="target">First</button><button class="target">Second</button><button disabled>Disabled</button><div id="plain"></div><svg></svg>';
  renderHook(() => useDevBridge());
  await act(async () => {});
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("bridge subscription lifetime", () => {
  it("keeps one subscription across state changes while commands use current state", async () => {
    cleanup();
    vi.mocked(onDevBridgeCommand).mockClear();
    const hook = renderHook(() => useDevBridge());
    await act(async () => {});
    const originalHandler = bridge.handler;
    const subscription = await vi.mocked(onDevBridgeCommand).mock.results[0].value;
    await command({ type: "open-cockpit" });
    expect(bridge.dispatch).toHaveBeenCalledTimes(1);
    bridge.visible = true;
    hook.rerender();
    await act(async () => {});
    expect(onDevBridgeCommand).toHaveBeenCalledTimes(1);
    expect(subscription).not.toHaveBeenCalled();
    expect(bridge.handler).toBe(originalHandler);
    await command({ type: "open-cockpit" });
    expect(bridge.dispatch).toHaveBeenCalledTimes(1);
    hook.unmount();
    expect(subscription).toHaveBeenCalledTimes(1);
  });
});

describe("scoped text failure diagnostics", () => {
  it.each(["assert-text", "wait-for-text"])(
    "%s retains actual text without changing failure",
    async (type) => {
      expect(await command({ type, selector: ".target", text: "QA", timeoutMs: 0 })).toMatchObject({
        ok: false,
        matchCount: 2,
        observedText: "First",
        observedTextTruncated: false,
      });
    },
  );

  it("bounds text and distinguishes a missing selector without dumping the page", async () => {
    document.querySelector(".target")!.textContent = "x".repeat(5000);
    const result = await command({ type: "assert-text", selector: ".target", text: "QA" });
    expect(result.ok).toBe(false);
    expect(result.observedText).toHaveLength(4096);
    expect(result.observedTextTruncated).toBe(true);
    expect(await command({ type: "assert-text", selector: ".missing", text: "QA" })).toMatchObject({
      ok: false,
      matchCount: 0,
      observedText: "",
      observedTextTruncated: false,
    });
    expect(await command({ type: "assert-text", text: "QA" })).not.toHaveProperty("observedText");
  });

  it("keeps successful assertion output unchanged", async () => {
    expect(await command({ type: "assert-text", selector: ".target", text: "First" })).toEqual({
      ok: true,
      text: "First",
      selector: ".target",
    });
  });
});

describe("full bridge keyboard commands", () => {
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

  it("does not claim application handling when no listener acts", async () => {
    expect(await command({ type: "press-escape-selector", selector: "#plain" })).toMatchObject({
      ok: true,
      escapeDispatched: true,
      defaultPrevented: false,
      isTrusted: false,
    });
  });

  describe.each(["focus-selector", "press-escape-selector"])("%s raw validation", (type) => {
    it.each([undefined, null, "", "  ", 42, {}, "[", ".missing", "svg"])(
      "rejects selector %j with a bounded command-specific error",
      async (selector) => {
        const result = await command({ type, selector });
        expect(result.ok).toBe(false);
        expect(result.error).toContain(type);
        expect(JSON.stringify(result).length).toBeLessThan(180);
      },
    );
    it.each([-1, 0.5, 2, null, "0", true, {}, 2 ** 32, 1e20])("rejects index %j", async (index) => {
      const result = await command({ type, selector: ".target", index });
      expect(result.ok).toBe(false);
      expect(result.error).toContain(type);
    });
  });
});
