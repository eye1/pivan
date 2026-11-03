import { act, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyableStatusTooltip } from "../components/CopyableStatusTooltip";

const RAW_TOOLTIP = "Backend + frontend physical footprint\nClassification: neutral\n";
const HINT = "App memory footprint.";
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const openDetails = () => fireEvent.click(screen.getByRole("button", { name: `${HINT} Details` }));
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
describe("CopyableStatusTooltip deliberate details", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clipboardMock();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("offers only a concise hint on hover/focus, never delayed documentation", () => {
    const { trigger, action } = renderTrigger();
    expect(trigger).toHaveAttribute("title", HINT);
    for (let i = 0; i < 3; i++) {
      fireEvent.mouseEnter(trigger);
      fireEvent.focus(trigger);
      advance(3000);
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.mouseLeave(trigger);
      fireEvent.blur(trigger);
    }
    expect(action).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(action).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    openDetails();
    expect(screen.getByRole("dialog")).toHaveFocus();
    expect(screen.getByRole("button", { name: `${HINT} Details` })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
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

  it("never opens or changes a checkbox by incidental hover/focus or opening details", () => {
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
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(change).not.toHaveBeenCalled();
    openDetails();
    expect(screen.getByRole("dialog")).toHaveTextContent("Full next-call privacy warning");
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(checkbox);
    expect(change).toHaveBeenCalledOnce();
  });

  it("dismisses on Escape, explicit Close and outside pointer, without reopening on internal travel", () => {
    const { trigger } = renderTrigger();
    openDetails();
    const copy = screen.getByRole("button", { name: "Copy details" });
    act(() => copy.focus());
    fireEvent.keyDown(copy, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: `${HINT} Details` })).toHaveFocus();
    fireEvent.mouseEnter(trigger);
    advance(3000);
    expect(screen.queryByRole("dialog")).toBeNull();
    openDetails();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    openDetails();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("allows pointer/focus travel and closes after departing both surfaces; cancels timers on unmount", () => {
    const view = renderTrigger();
    openDetails();
    const dialog = screen.getByRole("dialog");
    act(() => dialog.blur());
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
