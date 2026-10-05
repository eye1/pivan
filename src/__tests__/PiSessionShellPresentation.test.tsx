import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PiSessionsSidebarPane } from "../features/session-launch/ui/PiSessionShellPresentation";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => null,
}));

describe("AI sessions sidebar presentation", () => {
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
      expect(within(region).getByText("No AI sessions")).toBeTruthy();
      expect(within(region).getByText("⌘4")).toBeTruthy();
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
