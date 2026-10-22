import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CockpitGeneralWidgets } from "../features/cockpit/ui/CockpitGeneralWidgets";
import { deriveAiSessionContext } from "../shared/aiSessionContext";
import type { PiRpcActivityEntry } from "../shared/piActivity";

function read(id: string, path: string, bytes: number): PiRpcActivityEntry {
  return {
    type: "tool-result",
    toolUseId: id,
    toolName: "read",
    filePath: path,
    content: "",
    isError: false,
    exactResultBytes: bytes,
    ts: 1000,
  };
}

describe("CockpitGeneralWidgets complete file list", () => {
  it.each([false, true])(
    "applies the file-only 5 KiB aggregate cutoff (qualifying: %s)",
    (qualifying) => {
      const activity: PiRpcActivityEntry[] = [
        read("below", "/ws/src/below.ts", 5119),
        read("decimal", "/ws/src/decimal.ts", 5000),
        read("context", "/ws/AGENTS.md", 8192),
        {
          type: "tool-result",
          toolUseId: "bash",
          toolName: "bash",
          content: "",
          exactResultBytes: 3000,
          isError: false,
          ts: 1000,
        },
      ];
      if (qualifying) {
        activity.push(
          read("at", "/ws/src/at.ts", 5120),
          read("above", "/ws/src/above.ts", 5121),
          read("first", "/ws/src/repeated.ts", 2560),
          read("second", "/ws/src/repeated.ts", 2560),
        );
      }
      render(
        <CockpitGeneralWidgets
          piRpcActivityLog={activity}
          piSessionStatusSnapshot={{
            status: "idle",
            currentModel: null,
            currentThinkingLevel: null,
            contextPct: 0,
            turnCount: 0,
            sessionCost: 0,
          }}
          aiSessionContext={deriveAiSessionContext(activity)}
          workspaceRoot="/ws"
          onOpenReadFile={vi.fn()}
          onInspectTool={vi.fn()}
        />,
      );
      const files = document.querySelector(".task-cockpit-largest-files-widget")!;
      expect(files.textContent).toContain("All session files 5 KB or larger");
      expect(files.textContent).not.toContain("below.ts");
      expect(files.textContent).not.toContain("decimal.ts");
      expect(files.textContent).not.toContain("AGENTS.md");
      const totals = screen.getByLabelText("Largest files read totals");
      expect(totals.textContent).toContain(
        qualifying ? "3 of 5 exact shown" : "0 of 2 exact shown",
      );
      expect(totals.textContent).toContain(qualifying ? "Total 25 KB" : "Total 9.9 KB");
      if (qualifying) {
        expect(within(files as HTMLElement).getAllByRole("button")).toHaveLength(3);
        expect(files.textContent).toContain("above.ts");
        expect(files.textContent).toContain("at.ts");
        expect(files.textContent).toContain("repeated.ts");
        expect(files.textContent).toContain("2 reads");
      } else {
        expect(files.textContent).toContain(
          "File reads exist, but none are 5 KB or larger with exact size data.",
        );
      }
      const tools = document.querySelector(".task-cockpit-largest-results-widget")!;
      expect(tools.textContent).toContain("tool results 2 KB or larger");
      expect(tools.textContent).toContain("2.9 KB");
      expect(screen.getByLabelText("Largest tool result totals").textContent).toContain(
        "1 exact shown",
      );
      expect(screen.getByLabelText("Context files read totals").textContent).toContain("1 item");
    },
  );

  it("renders every qualifying row with truthful totals and opens the final row beyond ten", () => {
    const activity = Array.from({ length: 12 }, (_, index) =>
      read(`read-${index}`, `/ws/src/file-${index}.ts`, 5120 + index),
    );
    activity.push(read("tiny", "/ws/src/tiny.ts", 1));
    activity.push(read("context", "/ws/AGENTS.md", 8192));
    const onOpenReadFile = vi.fn();
    render(
      <CockpitGeneralWidgets
        piRpcActivityLog={activity}
        piSessionStatusSnapshot={{
          status: "idle",
          currentModel: null,
          currentThinkingLevel: null,
          contextPct: 0,
          turnCount: 0,
          sessionCost: 0,
        }}
        aiSessionContext={deriveAiSessionContext(activity)}
        workspaceRoot="/ws"
        onOpenReadFile={onOpenReadFile}
        onInspectTool={vi.fn()}
      />,
    );
    const list = screen.getByLabelText("Largest files read");
    const buttons = within(list).getAllByRole("button");
    expect(buttons).toHaveLength(12);
    expect(screen.getByLabelText("Largest files read totals").textContent).toContain(
      "12 of 13 exact shown",
    );
    expect(list.textContent).not.toContain("tiny.ts");
    expect(list.textContent).not.toContain("AGENTS.md");
    expect(screen.getByLabelText("Context files read totals").textContent).toContain("1 item");
    const finalButton = buttons[buttons.length - 1];
    expect(finalButton.textContent).toContain("file-0.ts");
    finalButton.focus();
    expect(document.activeElement).toBe(finalButton);
    fireEvent.click(finalButton);
    expect(onOpenReadFile).toHaveBeenCalledExactlyOnceWith("/ws/src/file-0.ts");
  });
});
