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
