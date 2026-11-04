import { act, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyableStatusTooltip } from "../components/CopyableStatusTooltip";

const RAW_TOOLTIP = "Backend + frontend physical footprint\nClassification: neutral\n";
const HINT = "App memory footprint.";
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const openDetails = () => {
  const trigger = document.querySelector<HTMLElement>(".status-copyable-details > :first-child")!;
  act(() => trigger.focus());
};
function clipboardMock() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return writeText;
}
function renderTrigger(tooltip = RAW_TOOLTIP) {
  const action = vi.fn();
  const view = render(
    <CopyableStatusTooltip hint={HINT} tooltip={tooltip}>
      <button type="button" title={tooltip} onClick={action}>
        Repair
      </button>
    </CopyableStatusTooltip>,
  );
  return { ...view, action, trigger: screen.getByRole("button", { name: "Repair" }) };
}
describe("CopyableStatusTooltip widget-owned details", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clipboardMock();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("admits hover at 1000 ms, cancels early departure and gives re-entry a full delay", () => {
    const { trigger, action } = renderTrigger();
    expect(trigger).not.toHaveAttribute("title");
    expect(document.querySelector(".status-details-toggle")).toBeNull();
    fireEvent.mouseEnter(trigger);
    advance(999);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.mouseLeave(trigger);
    advance(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.mouseEnter(trigger);
    advance(999);
    expect(screen.queryByRole("dialog")).toBeNull();
    advance(1);
    expect(screen.getByRole("dialog")).toHaveTextContent(RAW_TOOLTIP.split("\n")[0]);
    expect(screen.getByRole("dialog")).not.toHaveFocus();
    expect(action).not.toHaveBeenCalled();
  });

  it("opens immediately on focus without stealing it or invoking the primary action", () => {
    const { trigger, action } = renderTrigger();
    fireEvent.mouseEnter(trigger);
    advance(500);
    openDetails();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    advance(2000);
    expect(trigger).toHaveFocus();
    expect(action).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(action).toHaveBeenCalledOnce();
  });

  it("cancels pending admission on Escape, outside pointer, empty diagnostics and unmount", () => {
    const view = renderTrigger();
    for (const dismiss of [
      () => fireEvent.keyDown(document.body, { key: "Escape" }),
      () => fireEvent.pointerDown(document.body),
    ]) {
      fireEvent.mouseEnter(view.trigger);
      advance(500);
      dismiss();
      advance(2000);
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.mouseLeave(view.trigger);
    }
    fireEvent.mouseEnter(view.trigger);
    view.rerender(
      <CopyableStatusTooltip hint={HINT} tooltip="  ">
        <span>Empty</span>
      </CopyableStatusTooltip>,
    );
    advance(2000);
    expect(screen.queryByRole("dialog")).toBeNull();
    view.unmount();
    const next = renderTrigger();
    fireEvent.mouseEnter(next.trigger);
    next.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps native memory activation idempotent after focus and ignores portalled actions", async () => {
    const writeText = clipboardMock();
    render(
      <CopyableStatusTooltip hint={HINT} tooltip={RAW_TOOLTIP} trigger="child">
        <button type="button">Memory</button>
      </CopyableStatusTooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Memory" });
    act(() => trigger.focus());
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledExactlyOnceWith(RAW_TOOLTIP);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
    advance(2000);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("does not restart admission across nested children and preserves child handlers", () => {
    const enter = vi.fn();
    const focus = vi.fn();
    render(
      <CopyableStatusTooltip hint={HINT} tooltip={RAW_TOOLTIP}>
        <span onMouseEnter={enter} onFocus={focus}>
          <span>First</span>
          <span>Second</span>
        </span>
      </CopyableStatusTooltip>,
    );
    const first = screen.getByText("First");
    const second = screen.getByText("Second");
    fireEvent.mouseEnter(first);
    advance(600);
    fireEvent.mouseOut(first, { relatedTarget: second });
    fireEvent.mouseOver(second, { relatedTarget: first });
    advance(400);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(enter).toHaveBeenCalledOnce();
    openDetails();
    expect(focus).toHaveBeenCalledOnce();
  });

  it("keeps details while focus is held in either surface and uses the custom departure grace", () => {
    render(
      <CopyableStatusTooltip hint={HINT} tooltip={RAW_TOOLTIP} closeDelayMs={250}>
        <button type="button">Anchor</button>
      </CopyableStatusTooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Anchor" });
    openDetails();
    fireEvent.mouseLeave(trigger);
    advance(1500);
    expect(screen.getByRole("dialog")).toBeTruthy();
    const copy = screen.getByRole("button", { name: "Copy details" });
    act(() => copy.focus());
    fireEvent.mouseLeave(screen.getByRole("dialog"));
    advance(1500);
    expect(copy).toHaveFocus();
    act(() => copy.blur());
    advance(249);
    expect(screen.getByRole("dialog")).toBeTruthy();
    advance(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps hover containment during focus departure and outside pointer never steals its action", () => {
    const outside = vi.fn();
    render(
      <>
        <CopyableStatusTooltip hint={HINT} tooltip={RAW_TOOLTIP}>
          <span>Status</span>
        </CopyableStatusTooltip>
        <button onClick={outside}>Outside</button>
      </>,
    );
    const trigger = screen.getByText("Status");
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    const copy = screen.getByRole("button", { name: "Copy details" });
    fireEvent.mouseEnter(copy);
    act(() => copy.focus());
    act(() => copy.blur());
    advance(2000);
    expect(screen.getByRole("dialog")).toBeTruthy();
    const target = screen.getByRole("button", { name: "Outside" });
    fireEvent.pointerDown(target);
    act(() => target.focus());
    fireEvent.click(target);
    expect(target).toHaveFocus();
    expect(outside).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps full multiline/blank/unbroken diagnostic rows and exact Copy payload", async () => {
    const text = "Header\n\n" + "VeryLongDiagnosticWithoutSpaces".repeat(300);
    const writeText = clipboardMock();
    renderTrigger(text);
    openDetails();
    const dialog = screen.getByRole("dialog");
    const lines = dialog.querySelectorAll(".status-details-line");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toHaveAttribute("aria-hidden", "true");
    expect(lines[1].textContent).toBe("\u00a0");
    expect(lines[2].textContent).toBe(text.split("\n")[2]);
    const copy = screen.getByRole("button", { name: "Copy details" });
    expect(dialog.querySelector(".status-details-text")!.contains(copy)).toBe(false);
    fireEvent.click(copy);
    await act(async () => {});
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
    expect(screen.getByText("Copied")).toBeTruthy();
  });

  it.each(["rejected", "missing"])(
    "reports %s clipboard access without discarding details",
    async (failure) => {
      const writeText = clipboardMock();
      if (failure === "rejected") writeText.mockRejectedValueOnce(new Error("denied"));
      else Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      renderTrigger();
      openDetails();
      fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
      await act(async () => {});
      expect(screen.getByText("Copy failed")).toBeTruthy();
      advance(1600);
      expect(screen.getByRole("button", { name: "Copy details" })).toBeTruthy();
    },
  );

  it("retains rich content and keyboard-accessible footer actions without nested buttons", async () => {
    const writeText = clipboardMock();
    const primary = vi.fn();
    const footer = vi.fn();
    render(
      <CopyableStatusTooltip
        hint={HINT}
        tooltip={RAW_TOOLTIP}
        content={<strong>Styled metric</strong>}
        surfaceClassName="custom"
        copyLabel="Copy values"
        footerAction={{ label: "Repair now", onClick: footer }}
      >
        <button type="button" onClick={primary}>
          Primary
        </button>
      </CopyableStatusTooltip>,
    );
    openDetails();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("custom");
    expect(screen.getByText("Styled metric").tagName).toBe("STRONG");
    const copy = screen.getByRole("button", { name: "Copy values" });
    act(() => copy.focus());
    advance(2000);
    expect(copy).toHaveFocus();
    fireEvent.click(copy);
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith(RAW_TOOLTIP);
    const action = screen.getByRole("button", { name: "Repair now" });
    expect(action.closest("button")).toBe(action);
    expect(screen.getByRole("button", { name: "Primary" }).contains(action)).toBe(false);
    act(() => action.focus());
    fireEvent.click(action);
    expect(footer).toHaveBeenCalledOnce();
    expect(primary).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reveals checkbox help without changing it; native label activation toggles exactly once", () => {
    const change = vi.fn();
    render(
      <CopyableStatusTooltip hint={HINT} tooltip="Full next-call privacy warning">
        <label>
          <input type="checkbox" onChange={change} />
          Guard
        </label>
      </CopyableStatusTooltip>,
    );
    const checkbox = screen.getByRole("checkbox");
    fireEvent.focus(checkbox);
    fireEvent.mouseEnter(checkbox);
    advance(2000);
    expect(screen.getByRole("dialog")).toHaveTextContent("Full next-call privacy warning");
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Guard"));
    expect(change).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(change).toHaveBeenCalledOnce();
  });

  it("dismisses on Escape, explicit Close and outside pointer, without reopening on internal travel", () => {
    const { trigger } = renderTrigger();
    openDetails();
    const copy = screen.getByRole("button", { name: "Copy details" });
    act(() => copy.focus());
    fireEvent.keyDown(copy, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
    advance(3000);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => trigger.blur());
    openDetails();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => trigger.blur());
    openDetails();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("allows pointer/focus travel and closes after departing both surfaces; cancels timers on unmount", () => {
    const view = renderTrigger();
    openDetails();
    const dialog = screen.getByRole("dialog");
    act(() => view.trigger.blur());
    fireEvent.mouseLeave(dialog);
    advance(1100);
    fireEvent.mouseEnter(dialog);
    advance(1500);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.mouseLeave(dialog);
    advance(1201);
    expect(screen.queryByRole("dialog")).toBeNull();
    openDetails();
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    view.unmount();
    advance(3000);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("updates displayed and copied facts while open, and disposes when diagnostics disappear", async () => {
    const writeText = clipboardMock();
    const child = <span>Memory</span>;
    const view = render(
      <CopyableStatusTooltip hint={HINT} tooltip="Before">
        {child}
      </CopyableStatusTooltip>,
    );
    openDetails();
    view.rerender(
      <CopyableStatusTooltip hint={HINT} tooltip="After">
        {child}
      </CopyableStatusTooltip>,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("After");
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("After");
    view.rerender(
      <CopyableStatusTooltip hint={HINT} tooltip="">
        {child}
      </CopyableStatusTooltip>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clamps details to the viewport even when a focused anchor has scrolled beyond it", () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 2000,
      bottom: 2020,
      left: 2000,
      right: 2040,
      width: 40,
      height: 20,
      x: 2000,
      y: 2000,
      toJSON: () => ({}),
    });
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200);
    try {
      renderTrigger();
      openDetails();
      const dialog = screen.getByRole("dialog");
      expect(Number.parseFloat(dialog.style.left)).toBeLessThanOrEqual(window.innerWidth - 16);
      expect(Number.parseFloat(dialog.style.top)).toBeLessThanOrEqual(window.innerHeight - 208);
      expect(Number.parseFloat(dialog.style.maxHeight)).toBeLessThanOrEqual(
        window.innerHeight - 16,
      );
    } finally {
      rect.mockRestore();
      height.mockRestore();
    }
  });

  it("bounds details and keeps line-box-safe wrapping in CSS", () => {
    const css = readFileSync(resolve(__dirname, "../styles/40-editor-toolbar.css"), "utf8");
    expect(css).toContain("width: min(440px, calc(100vw - 16px));");
    expect(css).toContain("position: fixed;");
    for (const rule of [
      "max-height: 240px;",
      "overflow-y: auto;",
      "overflow-wrap: anywhere;",
      "white-space: pre-wrap;",
    ])
      expect(css).toContain(rule);
  });

  it("leaves a plain trigger untouched for empty diagnostics", () => {
    render(
      <CopyableStatusTooltip hint={HINT} tooltip="  ">
        <span title="native fallback">Plain</span>
      </CopyableStatusTooltip>,
    );
    expect(screen.getByText("Plain")).toHaveAttribute("title", "native fallback");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
