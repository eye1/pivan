import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PiSessionsSidebarPane } from "../features/session-launch/ui/PiSessionShellPresentation";
import {
  PiSessionShellContext,
  type PiSessionTabView,
} from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => null,
}));

// jsdom has no native pointer capture/layout; supply only those platform seams.
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly isPrimary: boolean;
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.isPrimary = init.isPrimary ?? true;
    this.pointerType = init.pointerType ?? "mouse";
  }
}

beforeEach(() => vi.stubGlobal("PointerEvent", TestPointerEvent));
afterEach(() => vi.unstubAllGlobals());

function dragFixture() {
  const tabs: PiSessionTabView[] = ["a", "b", "c"].map((sessionId, index) => ({
    sessionId,
    cockpitSessionId: index,
    label: sessionId,
    status: index === 0 ? "running" : "idle",
    isActive: index === 1,
  }));
  const shell = createPiSessionShellMock({ tabs });
  const view = (currentTabs = tabs) => (
    <PiSessionShellContext.Provider value={{ ...shell.value, tabs: currentTabs }}>
      <PiSessionsSidebarPane />
    </PiSessionShellContext.Provider>
  );
  const rendered = render(view());
  const list = screen.getByRole("tablist");
  const rows = screen.getAllByRole("tab");
  vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 160));
  rows.forEach((row, index) => {
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 10 + index * 50, 200, 45),
    );
    Object.assign(row, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
    });
  });
  const down = (row = rows[0], init: PointerEventInit = {}) =>
    fireEvent.pointerDown(row, {
      clientX: 40,
      clientY: row.getBoundingClientRect().top + 20,
      button: 0,
      ...init,
    });
  const move = (y = 140, x = 40) => fireEvent.pointerMove(list, { clientX: x, clientY: y });
  const up = (y = 140, x = 40) => fireEvent.pointerUp(list, { clientX: x, clientY: y });
  return {
    ...rendered,
    shell,
    rows,
    list,
    down,
    move,
    up,
    update: (next = tabs) => rendered.rerender(view(next)),
  };
}

describe("AI sessions sidebar presentation", () => {
  it.each([
    [0, 140, "c", "after"],
    [2, 5, "a", "before"],
  ] as const)(
    "commits row %s at %s only on release, with feedback and no activation/close",
    (index, y, target, edge) => {
      const f = dragFixture();
      f.down(f.rows[index]);
      f.move(y);
      expect(f.rows[index]).toHaveClass("pi-session-tab-dragging");
      expect(f.rows[target === "c" ? 2 : 0]).toHaveClass(
        edge === "after" ? "pi-session-tab-insert-after" : "pi-session-tab-insert-before",
      );
      expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
      f.up(y);
      expect(f.shell.value.reorderPiSession).toHaveBeenCalledExactlyOnceWith(
        index === 0 ? "a" : "c",
        target,
        edge,
      );
      fireEvent.click(f.rows[index], { detail: 1 });
      expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
      expect(f.shell.value.closePiSession).not.toHaveBeenCalled();
      expect(f.shell.value.openPiSession).not.toHaveBeenCalled();
      expect(f.shell.value.renamePiSession).not.toHaveBeenCalled();
      expect(f.rows[1]).toHaveAttribute("aria-selected", "true");
      expect(f.rows[index]).not.toHaveClass("pi-session-tab-dragging");
      f.down(f.rows[1]);
      f.up(70);
      fireEvent.click(f.rows[1], { detail: 1 });
      expect(f.shell.value.selectPiSession).toHaveBeenCalledExactlyOnceWith("b");
      fireEvent.click(within(f.rows[0]).getByRole("button"));
      expect(f.shell.value.closePiSession).toHaveBeenCalledExactlyOnceWith("a");
    },
  );

  it.each([
    [0, 5],
    [0, 40],
    [1, 55],
    [1, 90],
    [2, 105],
    [2, 140],
    [0, 55],
    [1, 40],
    [1, 105],
    [2, 90],
  ])("does not advertise or commit unchanged row %s placement at %s", (index, y) => {
    const f = dragFixture();
    f.down(f.rows[index]);
    f.move(index === 2 ? 5 : 140);
    expect(
      f.list.querySelector(".pi-session-tab-insert-before, .pi-session-tab-insert-after"),
    ).not.toBeNull();
    f.move(y);
    expect(f.rows[index]).toHaveClass("pi-session-tab-dragging");
    expect(
      f.list.querySelector(".pi-session-tab-insert-before, .pi-session-tab-insert-after"),
    ).toBeNull();
    f.up(y);
    expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
    fireEvent.click(f.rows[index], { detail: 1 });
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
    expect(f.shell.value.closePiSession).not.toHaveBeenCalled();
  });

  it("shows no insertion cue for a single row", () => {
    const f = dragFixture();
    f.update(f.shell.value.tabs.slice(0, 1));
    f.down();
    f.move(40);
    f.up(40);
    expect(
      f.list.querySelector(".pi-session-tab-insert-before, .pi-session-tab-insert-after"),
    ).toBeNull();
    expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
  });

  it("withdraws an obsolete cue when removing a row makes the placement a no-op", () => {
    const f = dragFixture();
    f.down(f.rows[2]);
    f.move(40);
    expect(f.rows[0]).toHaveClass("pi-session-tab-insert-after");
    f.update(f.shell.value.tabs.filter((tab) => tab.sessionId !== "b"));
    expect(f.rows[0]).not.toHaveClass("pi-session-tab-insert-after");
    f.up(40);
    expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
  });

  it.each([
    [2, 10, "a"],
    [2, 20, "a"],
    [2, 40, "a"],
    [2, 55, "a"],
    [2, 57, "a"],
    [0, 60, "b"],
    [0, 70, "b"],
    [0, 90, "b"],
    [0, 105, "b"],
    [0, 107, "b"],
  ] as const)(
    "uses only the bottom of row %s at y=%s, including row halves and following gaps",
    (sourceIndex, y, targetId) => {
      const f = dragFixture();
      f.down(f.rows[sourceIndex]);
      f.move(y);
      const targetRow = f.rows[targetId === "a" ? 0 : 1];
      expect(targetRow).toHaveClass("pi-session-tab-insert-after");
      expect(f.list.querySelector(".pi-session-tab-insert-before")).toBeNull();
      f.up(y);
      expect(f.shell.value.reorderPiSession).toHaveBeenCalledExactlyOnceWith(
        sourceIndex === 2 ? "c" : "a",
        targetId,
        "after",
      );
    },
  );

  it("does not mistake a clipped first row for the top-of-list space when scrolling", () => {
    const f = dragFixture();
    f.rows.forEach((row, index) => {
      vi.mocked(row.getBoundingClientRect).mockReturnValue(
        new DOMRect(0, -40 + index * 50, 200, 45),
      );
    });
    f.down(f.rows[2]);
    f.move(1);
    expect(f.rows[0]).toHaveClass("pi-session-tab-insert-after");
    expect(f.list.querySelector(".pi-session-tab-insert-before")).toBeNull();
    f.up(1);
    expect(f.shell.value.reorderPiSession).toHaveBeenCalledExactlyOnceWith("c", "a", "after");
  });

  it("keeps below-threshold clicks and keyboard activation ordinary", () => {
    const f = dragFixture();
    f.down();
    f.move(33);
    f.up(33);
    fireEvent.click(f.rows[0], { detail: 1 });
    expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
    expect(f.shell.value.selectPiSession).toHaveBeenCalledExactlyOnceWith("a");
    f.down();
    f.move();
    f.up();
    fireEvent.click(f.rows[1], { detail: 0 });
    expect(f.shell.value.selectPiSession).toHaveBeenLastCalledWith("b");
  });

  it.each(["cancel", "lost", "escape", "outside", "source-removed", "target-removed"])(
    "cancels %s without committing stale positions or leaving feedback",
    (reason) => {
      const f = dragFixture();
      f.down();
      f.move();
      if (reason === "cancel") fireEvent.pointerCancel(f.list);
      if (reason === "lost") fireEvent.lostPointerCapture(f.list);
      if (reason === "escape") fireEvent.keyDown(f.rows[0], { key: "Escape" });
      if (reason === "outside") {
        f.move(140, 250);
        expect(f.rows[2]).not.toHaveClass("pi-session-tab-insert-after");
      }
      if (reason === "source-removed" || reason === "target-removed")
        f.update(
          f.shell.value.tabs.filter(
            (tab) => tab.sessionId !== (reason === "source-removed" ? "a" : "c"),
          ),
        );
      f.up(140, reason === "outside" ? 250 : 40);
      expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
      expect(f.list.querySelector(".pi-session-tab-dragging")).toBeNull();
      fireEvent.click(f.rows[0], { detail: 1 });
      expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
    },
  );

  it.each([{ button: 2 }, { isPrimary: false }, { pointerType: "touch" }])(
    "ignores unsupported pointer %j and external native drag",
    (init) => {
      const f = dragFixture();
      f.down(f.rows[0], init);
      f.move();
      f.up();
      expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
      expect(fireEvent.dragStart(f.rows[0])).toBe(false);
      fireEvent.drop(f.rows[2], { dataTransfer: { getData: () => "foreign" } });
      expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
    },
  );

  it.each([
    [0, false],
    [0, true],
    [1, false],
    [1, true],
  ] as const)("does not drag or select from row %s close (descendant: %s)", (index, descendant) => {
    const f = dragFixture();
    const close = within(f.rows[index]).getByRole("button");
    const target = descendant ? close.appendChild(document.createElement("span")) : close;
    f.down(target);
    expect(f.rows[index].setPointerCapture).not.toHaveBeenCalled();
    f.move();
    expect(
      f.list.querySelector(
        ".pi-session-tab-dragging, .pi-session-tab-insert-before, .pi-session-tab-insert-after",
      ),
    ).toBeNull();
    f.up();
    expect(f.rows[index].releasePointerCapture).not.toHaveBeenCalled();
    expect(f.shell.value.reorderPiSession).not.toHaveBeenCalled();
    fireEvent.click(target);
    expect(f.shell.value.closePiSession).toHaveBeenCalledExactlyOnceWith(index === 0 ? "a" : "b");
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
    expect(f.rows[1]).toHaveAttribute("aria-selected", "true");
  });

  it("releases row drag capture on disposal", () => {
    const f = dragFixture();
    f.down();
    f.move();
    f.unmount();
    expect(f.rows[0].releasePointerCapture).toHaveBeenCalledWith(1);
  });

  it.each([true, false])(
    "names the empty sidebar with workspace availability %s",
    (canOpenPiSession) => {
      const shell = createPiSessionShellMock({ canOpenPiSession });
      render(
        <PiSessionShellContext.Provider value={shell.value}>
          <PiSessionsSidebarPane />
        </PiSessionShellContext.Provider>,
      );
      const region = screen.getByRole("region", { name: "AI Sessions" });
      expect(within(region).getByText("AI Sessions")).toBeTruthy();
      expect(within(region).getByText("No AI sessions")).toBeTruthy();
      expect(within(region).queryByText("⌘4")).toBeNull();
      expect(region.querySelector(".section-title-row .task-filter-row")).toBeNull();
      expect(screen.queryByRole("tablist")).toBeNull();
    },
  );

  it.each([0, 43, 100, null, undefined])(
    "renders progress %s decoratively with a description, preserving tab and close behavior",
    (taskProgressPercent) => {
      const shell = createPiSessionShellMock({
        tabs: [
          {
            sessionId: "task-session",
            cockpitSessionId: 7,
            label: "A long implementation session name",
            status: "blocked",
            isActive: true,
            taskProgressPercent,
          },
        ],
      });
      render(
        <PiSessionShellContext.Provider value={shell.value}>
          <PiSessionsSidebarPane />
        </PiSessionShellContext.Provider>,
      );
      const row = screen.getByRole("tab");
      const fill = row.querySelector<HTMLElement>(".pi-session-tab-progress-fill");
      if (taskProgressPercent == null) {
        expect(fill).toBeNull();
        expect(row).not.toHaveAttribute("aria-description");
      } else {
        expect(fill).toHaveStyle({ width: `${taskProgressPercent}%` });
        expect(fill).toHaveAttribute("aria-hidden", "true");
        expect(row).toHaveAccessibleDescription(`Task checklist progress: ${taskProgressPercent}%`);
      }
      expect(row).toHaveAttribute("aria-selected", "true");
      expect(within(row).getByText("blocked")).toBeTruthy();
      row.focus();
      expect(row).toHaveFocus();
      fireEvent.click(row);
      fireEvent.click(within(row).getByRole("button", { name: /Close/ }));
      expect(shell.value.selectPiSession).toHaveBeenCalledExactlyOnceWith("task-session");
      expect(shell.value.closePiSession).toHaveBeenCalledExactlyOnceWith("task-session");
    },
  );

  it.each([0, 43, 100, null, undefined])(
    "keeps selection independent of focus and progress %s when selection moves",
    (taskProgressPercent) => {
      const tabs = [
        {
          sessionId: "task-session",
          cockpitSessionId: 7,
          label: "Task session",
          status: "idle",
          isActive: true,
          taskProgressPercent,
        },
        {
          sessionId: "ordinary-session",
          cockpitSessionId: 8,
          label: "Ordinary session",
          status: "idle",
          isActive: false,
        },
      ];
      const shell = createPiSessionShellMock({ tabs });
      const { rerender } = render(
        <PiSessionShellContext.Provider value={shell.value}>
          <PiSessionsSidebarPane />
        </PiSessionShellContext.Provider>,
      );
      const [taskRow, ordinaryRow] = screen.getAllByRole("tab");
      ordinaryRow.focus();
      expect(ordinaryRow).toHaveFocus();
      expect(taskRow).toHaveClass("active");
      expect(taskRow).toHaveAttribute("aria-selected", "true");
      expect(ordinaryRow).not.toHaveClass("active");
      expect(ordinaryRow).toHaveAttribute("aria-selected", "false");
      fireEvent.click(ordinaryRow);
      expect(shell.value.selectPiSession).toHaveBeenCalledExactlyOnceWith("ordinary-session");

      rerender(
        <PiSessionShellContext.Provider
          value={{
            ...shell.value,
            tabs: tabs.map((tab) => ({ ...tab, isActive: !tab.isActive })),
          }}
        >
          <PiSessionsSidebarPane />
        </PiSessionShellContext.Provider>,
      );
      expect(taskRow).not.toHaveClass("active");
      expect(taskRow).toHaveAttribute("aria-selected", "false");
      expect(ordinaryRow).toHaveClass("active");
      expect(ordinaryRow).toHaveAttribute("aria-selected", "true");
      expect(ordinaryRow.querySelector(".pi-session-tab-progress-fill")).toBeNull();
      const fill = taskRow.querySelector(".pi-session-tab-progress-fill");
      if (taskProgressPercent == null) {
        expect(fill).toBeNull();
      } else {
        expect(fill).toHaveStyle({ width: `${taskProgressPercent}%` });
        expect(taskRow).toHaveAccessibleDescription(
          `Task checklist progress: ${taskProgressPercent}%`,
        );
      }
      taskRow.focus();
      expect(taskRow).toHaveFocus();
      expect(ordinaryRow).toHaveClass("active");
      fireEvent.click(within(taskRow).getByRole("button", { name: "Close Task session" }));
      expect(shell.value.closePiSession).toHaveBeenCalledExactlyOnceWith("task-session");
      expect(shell.value.selectPiSession).toHaveBeenCalledTimes(1);
    },
  );

  it.each([1, 2])(
    "names the populated list and preserves %s user labels and routing IDs",
    (count) => {
      const tabs = Array.from({ length: count }, (_, index) => ({
        sessionId: `pi-session-${index}`,
        cockpitSessionId: index,
        label: `My Pi session ${index}`,
        status: "idle",
        isActive: index === 0,
      }));
      const shell = createPiSessionShellMock({ tabs });
      render(
        <PiSessionShellContext.Provider value={shell.value}>
          <PiSessionsSidebarPane />
        </PiSessionShellContext.Provider>,
      );
      const region = screen.getByRole("region", { name: "AI Sessions" });
      expect(within(region).getByText("AI Sessions")).toBeTruthy();
      expect(within(region).queryByText("⌘4")).toBeNull();
      expect(region.querySelector(".section-title-row .task-filter-row")).toBeNull();
      const list = screen.getByRole("tablist", { name: "AI sessions" });
      const rows = within(list).getAllByRole("tab");
      expect(rows).toHaveLength(count);
      expect(rows[0].getAttribute("aria-selected")).toBe("true");
      expect(within(rows[0]).getByText("My Pi session 0")).toBeTruthy();
      fireEvent.click(rows[count - 1]);
      expect(shell.value.selectPiSession).toHaveBeenCalledWith(`pi-session-${count - 1}`);
      fireEvent.click(within(rows[0]).getByRole("button", { name: "Close My Pi session 0" }));
      expect(shell.value.closePiSession).toHaveBeenCalledWith("pi-session-0");
      expect(shell.value.selectPiSession).toHaveBeenCalledTimes(1);
    },
  );
});
