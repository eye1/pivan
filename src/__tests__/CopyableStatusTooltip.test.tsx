import { act, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyableStatusTooltip } from "../components/CopyableStatusTooltip";

const RAW_TOOLTIP = ["Backend + frontend physical footprint", "Classification: neutral", ""].join(
  "\n",
);

function advanceTimers(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function hoverOpen(trigger: HTMLElement) {
  fireEvent.mouseEnter(trigger);
  advanceTimers(1000);
}

function clipboardMock() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  return writeText;
}

function readEditorToolbarCss() {
  return readFileSync(resolve(__dirname, "../styles/40-editor-toolbar.css"), "utf-8");
}

function cssRule(css: string, selector: string) {
  return (
    css.match(
      new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{[^}]*\\}`),
    )?.[0] ?? ""
  );
}

function renderTrigger(overrides?: { tooltip?: string; closeDelayMs?: number }) {
  const onClick = vi.fn();
  const { container } = render(
    <CopyableStatusTooltip
      tooltip={overrides?.tooltip ?? RAW_TOOLTIP}
      closeDelayMs={overrides?.closeDelayMs}
    >
      <button
        type="button"
        className="trigger"
        title={RAW_TOOLTIP}
        aria-label="Git divergence"
        onClick={onClick}
      >
        Git issue
      </button>
    </CopyableStatusTooltip>,
  );
  const trigger = container.querySelector(".trigger") as HTMLElement;
  return { container, onClick, trigger };
}

describe("CopyableStatusTooltip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clipboardMock();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("reveals the details surface on hover and focus and strips the native title", () => {
    const { trigger } = renderTrigger();

    expect(trigger).not.toHaveAttribute("title");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.mouseEnter(trigger);
    advanceTimers(999);
    expect(screen.queryByRole("dialog")).toBeNull();
    advanceTimers(1);
    expect(screen.getByRole("dialog", { name: "Status indicator details" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start repair session…" })).toBeNull();

    fireEvent.mouseLeave(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.focus(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps the surface open while moving to it and closes after the grace period once both are left", () => {
    const { trigger } = renderTrigger({ closeDelayMs: 1500 });

    hoverOpen(trigger);
    const surface = screen.getByRole("dialog");

    // Moving onto the surface cancels the close scheduled by leaving the trigger.
    fireEvent.mouseLeave(trigger);
    advanceTimers(1400);
    fireEvent.mouseEnter(surface);
    advanceTimers(2000);
    expect(screen.getByRole("dialog")).toBeTruthy();

    // Leaving both starts exactly one grace period of 1500 ms.
    fireEvent.mouseLeave(surface);
    advanceTimers(1499);
    expect(screen.getByRole("dialog")).toBeTruthy();
    advanceTimers(2);
    expect(screen.queryByRole("dialog")).toBeNull();

    // Re-hovering after a scheduled close cancels it.
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseLeave(trigger);
    fireEvent.mouseEnter(trigger);
    advanceTimers(3000);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("renders multiline, blank, and long details as line-box-safe rows", () => {
    const tooltip = [
      "Backend + frontend physical footprint",
      "",
      "VeryLongDiagnosticSegmentWithoutSpaces".repeat(4),
    ].join("\n");
    const { trigger } = renderTrigger({ tooltip });

    hoverOpen(trigger);
    const surface = screen.getByRole("dialog", { name: "Status indicator details" });
    const text = surface.querySelector(".status-details-text") as HTMLElement | null;
    const lines = Array.from(surface.querySelectorAll(".status-details-line"));
    const copyButton = screen.getByRole("button", { name: "Copy details" });

    expect(text).toBeTruthy();
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveTextContent("Backend + frontend physical footprint");
    expect(lines[1]).toHaveAttribute("aria-hidden", "true");
    expect(lines[1].textContent).toBe("\u00a0");
    expect(lines[2]).toHaveTextContent("VeryLongDiagnosticSegmentWithoutSpaces");
    expect(text!.contains(copyButton)).toBe(false);
    expect(surface.contains(copyButton)).toBe(true);
  });

  it("keeps details text on normal block line layout in toolbar CSS", () => {
    const css = readEditorToolbarCss();
    const textRule = cssRule(css, ".status-details-text");
    const lineRule = cssRule(css, ".status-details-line");

    expect(textRule).toContain("display: block;");
    expect(textRule).toContain("line-height: 1.45;");
    expect(textRule).toContain("max-height: 240px;");
    expect(textRule).toContain("overflow-y: auto;");
    expect(textRule).not.toContain("display: flex;");
    expect(textRule).not.toContain("flex-direction: column;");
    expect(lineRule).toContain("display: block;");
    expect(lineRule).toContain("min-height: 1.45em;");
    expect(lineRule).toContain("line-height: inherit;");
    expect(lineRule).toContain("white-space: pre-wrap;");
    expect(lineRule).toContain("overflow-wrap: anywhere;");
  });

  it("copies the exact raw multiline diagnostic string", async () => {
    const writeText = clipboardMock();
    const { trigger } = renderTrigger();

    hoverOpen(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await act(async () => {});

    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText).toHaveBeenCalledWith(RAW_TOOLTIP);
    expect(screen.getByText("Copied")).toBeTruthy();
  });

  it("shows failure feedback when the clipboard write rejects", async () => {
    const writeText = clipboardMock();
    writeText.mockRejectedValueOnce(new Error("denied"));
    const { trigger } = renderTrigger();

    hoverOpen(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await act(async () => {});

    expect(writeText).toHaveBeenCalledOnce();
    expect(screen.getByText("Copy failed")).toBeTruthy();

    // Feedback resets so the raw content stays available for another attempt.
    await act(async () => {
      advanceTimers(1600);
    });
    expect(screen.getByRole("button", { name: "Copy details" })).toBeTruthy();
  });

  it("shows failure feedback when the clipboard API is unavailable", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    const { trigger } = renderTrigger();

    hoverOpen(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await act(async () => {});

    expect(screen.getByText("Copy failed")).toBeTruthy();
  });

  it("preserves the trigger click action and adds keyboard access for inert triggers", () => {
    const { container, onClick, trigger } = renderTrigger();

    fireEvent.click(trigger);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".status-details-surface")).toBeNull();

    render(
      <CopyableStatusTooltip tooltip={RAW_TOOLTIP}>
        <span role="status" className="inert-trigger" title={RAW_TOOLTIP} aria-label="Net offline">
          Net offline
        </span>
      </CopyableStatusTooltip>,
    );
    const inert = screen.getByRole("status");
    expect(inert).toHaveAttribute("tabindex", "0");
    expect(inert).not.toHaveAttribute("title");

    fireEvent.focus(inert);
    expect(screen.getByRole("dialog", { name: "Status indicator details" })).toBeTruthy();
    void container;
  });

  it("closes the surface on Escape while keeping later hovers working", () => {
    const { trigger } = renderTrigger();

    hoverOpen(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    advanceTimers(2000);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.mouseLeave(trigger);
    hoverOpen(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("opts into rich content while preserving copy text and focus traversal", async () => {
    const writeText = clipboardMock();
    render(
      <CopyableStatusTooltip
        tooltip="Backend 32M"
        content={<strong>Styled metric</strong>}
        surfaceClassName="custom-surface"
        copyLabel="Copy values"
      >
        <span aria-label="Memory">32M</span>
      </CopyableStatusTooltip>,
    );
    const trigger = screen.getByLabelText("Memory");
    fireEvent.focus(trigger);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("custom-surface");
    expect(screen.getByText("Styled metric").tagName).toBe("STRONG");
    expect(dialog.querySelector(".status-details-line")).toBeNull();
    const copy = screen.getByRole("button", { name: "Copy values" });
    fireEvent.blur(trigger, { relatedTarget: copy });
    fireEvent.focus(copy);
    advanceTimers(1500);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(copy);
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("Backend 32M");
    fireEvent.blur(copy, { relatedTarget: document.body });
    advanceTimers(1201);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps native footer buttons keyboard-focusable and isolates their activation from the trigger", async () => {
    const onAction = vi.fn();
    const onTrigger = vi.fn();
    const writeText = clipboardMock();
    render(
      <CopyableStatusTooltip
        tooltip={RAW_TOOLTIP}
        footerAction={{ label: "Start repair session…", onClick: onAction }}
      >
        <button type="button" onClick={onTrigger}>
          Status
        </button>
      </CopyableStatusTooltip>,
    );

    const trigger = screen.getByRole("button", { name: "Status" });
    act(() => trigger.focus());
    expect(trigger).toHaveFocus();
    const dialog = screen.getByRole("dialog");
    const action = screen.getByRole("button", { name: "Start repair session…" });
    expect(dialog.querySelector(".status-details-text")!.contains(action)).toBe(false);
    expect(action.closest("button")).toBe(action);
    expect(trigger.contains(action)).toBe(false);
    expect(onAction).not.toHaveBeenCalled();

    const copy = screen.getByRole("button", { name: "Copy details" });
    act(() => copy.focus());
    expect(copy).toHaveFocus();
    fireEvent.click(copy);
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith(RAW_TOOLTIP);
    expect(onAction).not.toHaveBeenCalled();
    expect(onTrigger).not.toHaveBeenCalled();
    act(() => action.focus());
    expect(action).toHaveFocus();
    expect(action).toHaveAttribute("type", "button");
    expect(action.tabIndex).toBe(0);
    expect(Array.from(dialog.querySelectorAll("button"))).toEqual([copy, action]);
    advanceTimers(2000);
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Native button click is the browser's Enter/Space activation path.
    fireEvent.click(action);
    expect(onAction).toHaveBeenCalledOnce();
    expect(onTrigger).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps pointer travel to the footer and Escape dismissal working", () => {
    const onAction = vi.fn();
    render(
      <CopyableStatusTooltip
        tooltip={RAW_TOOLTIP.repeat(100)}
        footerAction={{ label: "Start repair session…", onClick: onAction }}
      >
        <button type="button">Status</button>
      </CopyableStatusTooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Status" });
    hoverOpen(trigger);
    fireEvent.mouseLeave(trigger);
    advanceTimers(1100);
    const action = screen.getByRole("button", { name: "Start repair session…" });
    fireEvent.mouseEnter(action);
    advanceTimers(2000);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(action, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
    hoverOpen(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Start repair session…" }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels short hovers and requires a fresh full delay after repeated re-entry", () => {
    const { trigger } = renderTrigger();
    for (let attempt = 0; attempt < 3; attempt++) {
      fireEvent.mouseEnter(trigger);
      advanceTimers(999);
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.mouseLeave(trigger);
      advanceTimers(2000);
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    hoverOpen(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("opens immediately on focus during pending hover and holds open after pointer departure", () => {
    const { trigger } = renderTrigger();
    fireEvent.mouseEnter(trigger);
    advanceTimers(500);
    act(() => trigger.focus());
    expect(screen.getByRole("dialog")).toBeTruthy();
    const copy = screen.getByRole("button", { name: "Copy details" });
    act(() => copy.focus());
    fireEvent.mouseLeave(trigger);
    advanceTimers(2000);
    expect(screen.getByRole("dialog")).toBeTruthy();
    act(() => copy.blur());
    advanceTimers(1200);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens an inert trigger immediately by click and cancels its pending opening", () => {
    const action = vi.fn();
    render(
      <CopyableStatusTooltip
        tooltip={RAW_TOOLTIP}
        footerAction={{ label: "Repair", onClick: action }}
      >
        <span aria-label="Inert status">
          Status <strong>nested</strong>
        </span>
      </CopyableStatusTooltip>,
    );
    const trigger = screen.getByLabelText("Inert status");
    fireEvent.mouseEnter(trigger);
    advanceTimers(500);
    fireEvent.click(screen.getByText("nested"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Repair" }));
    advanceTimers(3000);
    expect(action).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("does not restart pending admission on internal travel or reopen after Escape", () => {
    render(
      <CopyableStatusTooltip tooltip={RAW_TOOLTIP}>
        <span aria-label="Status">
          Outer <strong>Inner</strong>
        </span>
      </CopyableStatusTooltip>,
    );
    const trigger = screen.getByLabelText("Status");
    const nested = screen.getByText("Inner");
    fireEvent.mouseEnter(trigger);
    advanceTimers(500);
    fireEvent.mouseLeave(trigger, { relatedTarget: nested });
    fireEvent.mouseEnter(nested, { relatedTarget: trigger });
    advanceTimers(500);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(trigger, { key: "Escape" });
    fireEvent.mouseEnter(nested, { relatedTarget: trigger });
    advanceTimers(2000);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels pending hover on Escape and disposal", () => {
    const { container, trigger } = renderTrigger();
    fireEvent.mouseEnter(trigger);
    advanceTimers(999);
    fireEvent.keyDown(trigger, { key: "Escape" });
    advanceTimers(2000);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.mouseEnter(trigger);
    expect(vi.getTimerCount()).toBe(1);
    // Unmount the owner, not merely its DOM wrapper.
    const pending = render(
      <CopyableStatusTooltip tooltip={RAW_TOOLTIP}>
        <span>Disposable</span>
      </CopyableStatusTooltip>,
    );
    fireEvent.mouseLeave(trigger);
    fireEvent.mouseEnter(screen.getByText("Disposable"));
    pending.unmount();
    expect(vi.getTimerCount()).toBe(0);
    advanceTimers(3000);
    expect(container.querySelector("[role=dialog]")).toBeNull();
  });

  it("leaves the plain trigger untouched for empty diagnostics", () => {
    render(
      <CopyableStatusTooltip tooltip="   ">
        <span className="plain" title="native fallback">
          plain
        </span>
      </CopyableStatusTooltip>,
    );

    const plain = screen.getByText("plain");
    expect(plain).toHaveAttribute("title", "native fallback");
    fireEvent.mouseEnter(plain);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
