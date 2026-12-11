import { act, fireEvent, screen, within } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { describe, expect, it, vi } from "vitest";
import { PiSessionsSidebarPane } from "../features/session-launch/ui/PiSessionShellPresentation";
import {
  ActivePiSessionContext,
  PiSessionShellContext,
  type PiSessionTabView,
} from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => null,
}));

function openSessions() {
  return within(screen.getByRole("tabpanel", { name: "Open" }));
}

function fixture() {
  const tabs: PiSessionTabView[] = ["a", "b", "c"].map((sessionId, index) => ({
    sessionId,
    cockpitSessionId: index,
    label: sessionId,
    status: "idle",
    groupId: index < 2 ? "E0002" : null,
  }));
  const shell = createPiSessionShellMock({ tabs });
  const view = (next = tabs) => (
    <PiSessionShellContext.Provider value={{ ...shell.value, tabs: next }}>
      <ActivePiSessionContext.Provider value="b">
        <PiSessionsSidebarPane />
      </ActivePiSessionContext.Provider>
    </PiSessionShellContext.Provider>
  );
  const rendered = renderWithProviders(view());
  return {
    ...rendered,
    tabs,
    shell,
    list: openSessions().getByRole("tablist"),
    rows: openSessions().getAllByRole("tab"),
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
    expect(fireEvent.contextMenu(f.rows[0])).toBe(false);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
    expect(f.shell.value.closePiSession).not.toHaveBeenCalled();
  });

  it("cancels a pointer action if the original target disappears or its cockpit mapping changes", () => {
    const f = fixture();
    fireEvent.pointerDown(f.rows[0]);
    f.update(f.tabs.slice(1));
    fireEvent.click(within(openSessions().getAllByRole("tab")[0]).getByRole("button"));
    expect(f.shell.value.closePiSession).not.toHaveBeenCalled();
    fireEvent.pointerDown(openSessions().getAllByRole("tab")[0]);
    f.update([{ ...f.tabs[1], cockpitSessionId: 99 }, f.tabs[2]]);
    fireEvent.click(openSessions().getAllByRole("tab")[0]);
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
    expect(f.shell.value.setSessionListInteraction).toHaveBeenLastCalledWith(true, false);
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
    fireEvent.keyUp(within(openSessions().getAllByRole("tab")[0]).getByRole("button"), { key });
    expect(f.shell.value.closePiSession).not.toHaveBeenCalled();
    const next = within(openSessions().getAllByRole("tab")[0]).getByRole("button");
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
    fireEvent.click(openSessions().getAllByRole("tab")[0]);
    expect(f.shell.value.selectPiSession).not.toHaveBeenCalled();
    fireEvent.pointerDown(openSessions().getAllByRole("tab")[0]);
    fireEvent.keyDown(f.list, { key: "Escape" });
    fireEvent.click(openSessions().getAllByRole("tab")[0]);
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
      renderWithProviders(
        <PiSessionShellContext.Provider value={shell.value}>
          <PiSessionsSidebarPane />
        </PiSessionShellContext.Provider>,
      );
      expect(screen.getByRole("region", { name: "AI Sessions" })).toBeTruthy();
      expect(screen.getByText("No AI sessions")).toBeTruthy();
      expect(openSessions().queryByRole("tablist")).toBeNull();
      expect(openSessions().queryByRole("heading")).toBeNull();
    },
  );

  it("puts type icon, status and pin on the bottom line, with an icon for every type", () => {
    const f = fixture();
    const cases = [
      {
        displayRole: "epic",
        status: "connected",
        text: "idle",
        type: "Epic assistant",
        hidden: true,
      },
      {
        displayRole: "creator",
        status: "running",
        text: "running",
        type: "Create task",
        hidden: true,
      },
      {
        displayRole: "task",
        status: "idle",
        text: "idle",
        type: "Implementation task",
        hidden: true,
      },
      {
        displayRole: "other",
        status: "disconnected",
        text: "disconnected",
        type: "AI session",
        hidden: false,
      },
      {
        displayRole: "other",
        status: "connecting",
        text: "connecting",
        type: "AI session",
        hidden: false,
      },
      {
        displayRole: "other",
        status: "unknown",
        text: "unknown",
        type: "AI session",
        hidden: false,
      },
    ] as const;
    f.update(
      cases.map(({ displayRole, status }, index) => ({
        ...f.tabs[0],
        sessionId: String(index),
        label: `Renamed ${index}`,
        displayRole,
        status,
      })),
    );
    const paths = new Set<string | null | undefined>();
    openSessions()
      .getAllByRole("tab")
      .forEach((row, index) => {
        const { text, type, hidden } = cases[index];
        const title = row.querySelector(".pi-session-tab-label")!;
        expect(title).toHaveTextContent(`Renamed ${index}`);
        expect(title.querySelector("svg, .pi-session-tab-status-dot")).toBeNull();
        const bottom = row.parentElement!.querySelector(".pi-session-tab-subtitle")!;
        expect(row.querySelector(".pi-session-tab-subtitle")).toBeNull();
        const icon = bottom.firstElementChild!;
        expect(icon).toHaveClass("pi-session-tab-type-icon");
        expect(icon).toHaveAttribute("aria-hidden", "true");
        expect(bottom.querySelector(".pi-session-tab-status-dot")).toHaveAttribute(
          "aria-hidden",
          "true",
        );
        expect(bottom).toHaveTextContent(text);
        const word = within(bottom as HTMLElement).getByText(text);
        expect(word.classList.contains("pi-session-tab-status-screen-reader")).toBe(hidden);
        expect(row).toHaveAccessibleName(new RegExp(text, "i"));
        expect(row).toHaveAccessibleDescription(type);
        paths.add(icon.querySelector("path")?.getAttribute("d"));
      });
    expect(paths.size).toBe(4);
  });

  it.each([0, 43, 100, null, undefined])(
    "keeps progress %s decorative and independent of focus/selection",
    (taskProgressPercent) => {
      const f = fixture();
      f.update(
        f.tabs.map((tab, i) => ({
          ...tab,
          displayRole: i === 0 ? "task" : "other",
          taskProgressPercent: i === 0 ? taskProgressPercent : null,
        })),
      );
      const row = openSessions().getAllByRole("tab")[0];
      const fill = row.querySelector(".pi-session-tab-progress-fill");
      expect(row.parentElement!.querySelector(".pi-session-tab-type-icon")).not.toBeNull();
      if (taskProgressPercent == null) {
        expect(fill).toBeNull();
        expect(row).toHaveAccessibleDescription("Implementation task");
      } else {
        expect(fill).toHaveStyle({ width: `${taskProgressPercent}%` });
        expect(fill).toHaveAttribute("aria-hidden", "true");
        expect(row).toHaveAccessibleDescription(
          `Implementation task · Task checklist progress: ${taskProgressPercent}%`,
        );
      }
      act(() => row.focus());
      expect(row).not.toHaveClass("active");
      expect(openSessions().getAllByRole("tab")[1]).toHaveAttribute("aria-selected", "true");
    },
  );
});
