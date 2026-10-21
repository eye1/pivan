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
  it("renders every qualifying row with truthful totals and opens the final row beyond ten", () => {
    const activity = Array.from({ length: 12 }, (_, index) =>
      read(`read-${index}`, `/ws/src/file-${index}.ts`, 2048 + index),
    );
    activity.push(read("tiny", "/ws/src/tiny.ts", 1));
    activity.push(read("context", "/ws/AGENTS.md", 5000));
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
