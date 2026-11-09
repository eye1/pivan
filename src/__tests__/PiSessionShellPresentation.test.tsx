import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PiSessionsSidebarPane } from "../features/session-launch/ui/PiSessionShellPresentation";
import {
  PiSessionShellContext,
  type PiSessionTabView,
} from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => null,
}));

function fixture() {
  const tabs: PiSessionTabView[] = ["a", "b", "c"].map((sessionId, index) => ({
    sessionId,
    cockpitSessionId: index,
    label: sessionId,
    status: "idle",
    isActive: index === 1,
    groupId: index < 2 ? "E0002" : null,
  }));
  const shell = createPiSessionShellMock({ tabs });
  const view = (next = tabs) => (
    <PiSessionShellContext.Provider value={{ ...shell.value, tabs: next }}>
      <PiSessionsSidebarPane />
    </PiSessionShellContext.Provider>
  );
  const rendered = render(view());
  return {
    ...rendered,
    tabs,
    shell,
    list: screen.getByRole("tablist"),
    rows: screen.getAllByRole("tab"),
    update: (next: PiSessionTabView[]) => rendered.rerender(view(next)),
  };
}

describe("grouped AI sessions presentation", () => {
  it("renders compact headings without manual order gestures or copy", () => {
    const f = fixture();
    expect(screen.getAllByRole("heading").map((node) => node.textContent)).toEqual([
      "E0002",
      "Other",
    ]);
    expect(f.list).not.toHaveAttribute("aria-description");
    expect(f.rows[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.click(f.rows[0]);
    fireEvent.click(within(f.rows[2]).getByRole("button", { name: "Close c" }));
    expect(f.shell.value.selectPiSession).toHaveBeenCalledExactlyOnceWith("a");
    expect(f.shell.value.closePiSession).toHaveBeenCalledExactlyOnceWith("c");
  });

  it("shows canonical slugs and falls back for missing and blank values", () => {
    const f = fixture();
    const shell = createPiSessionShellMock({
      tabs: f.tabs,
      epicSlugsById: new Map([["E0002", "long-hyphenated-slug"]]),
    });
    f.rerender(
      <PiSessionShellContext.Provider value={shell.value}>
        <PiSessionsSidebarPane />
      </PiSessionShellContext.Provider>,
    );
    expect(screen.getAllByRole("heading").map((node) => node.textContent)).toEqual([
      "E0002 · long-hyphenated-slug",
      "Other",
    ]);
    shell.value.epicSlugsById = new Map([["E0002", "   "]]);
    f.rerender(
      <PiSessionShellContext.Provider value={{ ...shell.value }}>
        <PiSessionsSidebarPane />
      </PiSessionShellContext.Provider>,
    );
    expect(screen.getAllByRole("heading").map((node) => node.textContent)).toEqual([
      "E0002",
      "Other",
    ]);
  });

  it("holds pointer and keyboard focus independently, including traversal within the list", () => {
    const f = fixture();
    fireEvent.pointerEnter(f.list);
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(true, false);
    act(() => f.rows[0].focus());
    fireEvent.pointerLeave(f.list);
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(true, false);
    act(() => f.rows[1].focus());
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(true, false);
    fireEvent.blur(f.rows[1], { relatedTarget: document.body });
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(false, true);
  });

  it("does not infer menu dismissal from leave/blur; preserves the existing no-default-menu contract", () => {
    const f = fixture();
    // App has no session menu (including no portal); global default prevention
    // is repeated locally. This is wiring evidence, NOT native popup proof.
    expect(fireEvent.contextMenu(f.rows[0])).toBe(false);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
    expect(f.shell.value.closePiSession).not.toHaveBeenCalled();
  });

  it("cancels a pointer action if the original target disappears or its cockpit mapping changes", () => {
    const f = fixture();
    fireEvent.pointerDown(f.rows[0]);
    f.update(f.tabs.slice(1));
    fireEvent.click(within(screen.getAllByRole("tab")[0]).getByRole("button"));
    expect(f.shell.value.closePiSession).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getAllByRole("tab")[0]);
    f.update([{ ...f.tabs[1], cockpitSessionId: 99 }, f.tabs[2]]);
    fireEvent.click(screen.getAllByRole("tab")[0]);
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
  });

  it("close and its blur/leave cannot release queued order; fresh input can", () => {
    const f = fixture();
    const close = within(f.rows[0]).getByRole("button");
    act(() => close.focus());
    fireEvent.pointerEnter(f.list);
    fireEvent.pointerDown(close);
    fireEvent.click(close);
    fireEvent.blur(close, { relatedTarget: document.body });
    fireEvent.pointerLeave(f.list);
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(true, false);
    fireEvent.pointerDown(document.body);
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(true, false); // actual focus remains in list
    fireEvent.blur(close, { relatedTarget: document.body });
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(false, true);
    expect(f.shell.value.closePiSession).toHaveBeenCalledExactlyOnceWith("a");
  });

  it.each(["Enter", " "])("binds keyboard close %s to its original identity", (key) => {
    const f = fixture();
    const close = within(f.rows[0]).getByRole("button");
    expect(close).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(close, { key });
    f.update(f.tabs.slice(1));
    fireEvent.keyUp(within(screen.getAllByRole("tab")[0]).getByRole("button"), { key });
    expect(f.shell.value.closePiSession).not.toHaveBeenCalled();
    const next = within(screen.getAllByRole("tab")[0]).getByRole("button");
    fireEvent.keyDown(next, { key });
    fireEvent.keyUp(next, { key });
    expect(f.shell.value.closePiSession).toHaveBeenCalledExactlyOnceWith("b");
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
  });

  it("cancels a disappeared/reappeared target and an Escape-cancelled action", () => {
    const f = fixture();
    fireEvent.pointerDown(f.rows[0]);
    f.update(f.tabs.slice(1));
    f.update(f.tabs);
    fireEvent.click(screen.getAllByRole("tab")[0]);
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getAllByRole("tab")[0]);
    fireEvent.keyDown(f.list, { key: "Escape" });
    fireEvent.click(screen.getAllByRole("tab")[0]);
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
  });

  it("retains a conservative hold through window loss and disposal", () => {
    const f = fixture();
    fireEvent(window, new Event("blur"));
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(true);
    f.unmount();
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(true);
  });

  it.each([true, false])(
    "retains empty-list state for workspace availability %s",
    (canOpenPiSession) => {
      const shell = createPiSessionShellMock({ canOpenPiSession });
      render(
        <PiSessionShellContext.Provider value={shell.value}>
          <PiSessionsSidebarPane />
        </PiSessionShellContext.Provider>,
      );
      expect(screen.getByRole("region", { name: "AI Sessions" })).toBeTruthy();
      expect(screen.getByText("No AI sessions")).toBeTruthy();
      expect(screen.queryByRole("tablist")).toBeNull();
      expect(screen.queryByRole("heading")).toBeNull();
    },
  );

  it.each([0, 43, 100, null, undefined])(
    "keeps progress %s decorative and independent of focus/selection",
    (taskProgressPercent) => {
      const f = fixture();
      f.update(
        f.tabs.map((tab, i) => ({
          ...tab,
          taskProgressPercent: i === 0 ? taskProgressPercent : null,
        })),
      );
      const row = screen.getAllByRole("tab")[0];
      const fill = row.querySelector(".pi-session-tab-progress-fill");
      if (taskProgressPercent == null) expect(fill).toBeNull();
      else {
        expect(fill).toHaveStyle({ width: `${taskProgressPercent}%` });
        expect(fill).toHaveAttribute("aria-hidden", "true");
        expect(row).toHaveAccessibleDescription(`Task checklist progress: ${taskProgressPercent}%`);
      }
      act(() => row.focus());
      expect(row).not.toHaveClass("active");
      expect(screen.getAllByRole("tab")[1]).toHaveAttribute("aria-selected", "true");
    },
  );
});
