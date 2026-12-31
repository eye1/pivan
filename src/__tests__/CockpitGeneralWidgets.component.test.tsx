import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CockpitGeneralWidgets } from "../features/cockpit/ui/CockpitGeneralWidgets";
import { deriveAiSessionContext } from "../shared/aiSessionContext";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { MIN_LARGEST_FILE_READ_BYTES } from "../features/cockpit/domain/fileReadCutoff";
import { expectedSizeLabel, qualifyingResultBytes } from "./factories/cockpitIndicatorCutoffs";
import { activityLoaded } from "../features/session-interaction/state/piRpcSlice";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";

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

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("CockpitGeneralWidgets complete file list", () => {
  it("keeps unbound relative reads visibly distinct from absolute paths with the same label", () => {
    const activity = [
      read("absolute", "/ws/docs/file.md", MIN_LARGEST_FILE_READ_BYTES + 880),
      read("unknown", "docs/file.md", MIN_LARGEST_FILE_READ_BYTES + 880),
    ];
    const open = vi.fn();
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
        onOpenReadFile={open}
        onInspectTool={vi.fn()}
      />,
    );
    const list = screen.getByLabelText("Largest files read");
    expect(within(list).getByText("/ws/docs/file.md")).toBeTruthy();
    expect(within(list).getByText("docs/file.md")).toBeTruthy();
    fireEvent.click(within(list).getByTitle("Open /ws/docs/file.md"));
    expect(open).toHaveBeenCalledWith("/ws/docs/file.md");
  });
  it("updates the settled Total immediately while preserving Unknown and real overcoverage", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.setSystemTime(60_000_000);
    const activity: PiRpcActivityEntry[] = [
      { type: "user-input", text: "tail", ts: 47_318_803 },
      { type: "text", delta: "last", ts: 54_627_787 },
    ];
    const sessionId = "authored";
    const activityRange = {
      sessionId,
      stopMessageId: null,
      complete: true,
      startMs: 1000,
      endMs: 54_627_787,
      activityCount: 2400,
    };
    const props = {
      sessionId,
      piRpcActivityLog: activity,
      piSessionStatusSnapshot: {
        status: "idle" as const,
        currentModel: null,
        currentThinkingLevel: null,
        contextPct: 0,
        turnCount: 0,
        sessionCost: 0,
      },
      aiSessionContext: deriveAiSessionContext(activity),
      workspaceRoot: "/ws",
      onOpenReadFile: vi.fn(),
      onInspectTool: vi.fn(),
    };
    const store = createTestStore({
      piRpc: {
        sessions: {
          [sessionId]: {
            sessionId,
            isConnected: true,
            isRunning: false,
            error: null,
            activeQuestion: null,
            status: "idle",
            activityLog: activity,
            activityRange,
            sessionTiming: {
              totals: { model: 600_000, tool: 0, idle: 0 },
              observed: true,
              phase: null,
              boundaryAt: 0,
              modelPhase: null,
              pendingIdle: null,
            },
          },
        },
      },
    });
    renderWithProviders(<CockpitGeneralWidgets {...props} />, { store });
    const originalRegion = screen.getByLabelText("Timing breakdown");
    const original = within(originalRegion);
    expect(original.getByText("Total").nextElementSibling?.textContent).toBe("15h 10m");
    expect(original.getByText("Unknown").nextElementSibling?.textContent).toBe("15h 00m");
    expect(original.getByText("Model work").nextElementSibling?.textContent).toBe("10m 00s");
    const note = originalRegion.querySelector(".cockpit-timing-note");
    expect(note).toBeEmptyDOMElement();
    act(() =>
      store.dispatch(
        activityLoaded({
          sessionId,
          entries: activity,
          activityRange: { ...activityRange, endMs: 2000 },
        }),
      ),
    );
    expect(note).toHaveTextContent("9m 59s (59900.0%)");
    expect(original.getByText("Total").nextElementSibling?.textContent).toBe("1s");
    expect(screen.queryByText("Unknown")).toBeNull();
    act(() =>
      store.dispatch(activityLoaded({ sessionId, entries: activity, activityRange: null })),
    );
    expect(original.getByText("Total").nextElementSibling?.textContent).toBe("—");
    expect(note).toBeEmptyDOMElement();
    expect(original.getByText("Model work").nextElementSibling?.textContent).toBe("10m 00s");
  });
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
          exactResultBytes: qualifyingResultBytes(),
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
      expect(files.textContent).not.toContain("below.ts");
      expect(files.textContent).not.toContain("decimal.ts");
      expect(files.textContent).not.toContain("AGENTS.md");
      const totals = screen.getByLabelText("Largest files read totals");
      expect(totals.textContent).toContain(qualifying ? "3 of 5 shown" : "0 of 2 shown");
      expect(totals.textContent).toContain(qualifying ? "Total 25 KB" : "Total 9.9 KB");
      if (qualifying) {
        expect(within(files as HTMLElement).getAllByRole("button")).toHaveLength(3);
        expect(files.textContent).toContain("above.ts");
        expect(files.textContent).toContain("at.ts");
        expect(files.textContent).toContain("repeated.ts");
        expect(files.textContent).toContain("2 reads");
      } else {
        expect(within(files as HTMLElement).queryAllByRole("button")).toHaveLength(0);
      }
      const tools = document.querySelector(".task-cockpit-largest-results-widget")!;
      expect(tools.textContent).toContain(expectedSizeLabel(qualifyingResultBytes()));
      expect(screen.getByLabelText("Largest tool result totals").textContent).toContain("1 shown");
      expect(screen.getByLabelText("Context files read totals").textContent).toContain("1 item");
    },
  );

  it("uses the plain shown wording for equal totals", () => {
    const activity: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "slow", name: "bash", input: { command: "build" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "slow",
        toolName: "bash",
        content: "ok",
        isError: false,
        durationMs: 6000,
        ts: 100,
      },
      read("large", "/ws/src/large.ts", MIN_LARGEST_FILE_READ_BYTES + 880),
    ];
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
    const badges = [
      screen.getByLabelText("Longest lasting tool call totals").textContent,
      screen.getByLabelText("Largest tool result totals").textContent,
      screen.getByLabelText("Largest files read totals").textContent,
    ];
    expect(badges[0]).toContain("1 shown");
    expect(badges[2]).toContain("1 shown");
  });

  it("renders every qualifying row with truthful totals and opens the final row beyond ten", () => {
    const activity = Array.from({ length: 12 }, (_, index) =>
      read(`read-${index}`, `/ws/src/file-${index}.ts`, MIN_LARGEST_FILE_READ_BYTES + index),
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
      "12 of 13 shown",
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

  it("shows one accessible estimated size and one total per file-read widget", () => {
    const inferred = (path: string, bytes: number | null) => ({
      path,
      command: "cat" as const,
      startLine: null,
      endLine: null,
      bytes,
      lines: bytes === null ? null : 10,
    });
    const activity: PiRpcActivityEntry[] = [
      read("exact", "/ws/src/both.ts", 2_500),
      {
        ...read("exact-context", "/ws/.agents/skills/demo/SKILL.md", 512),
        type: "tool-result",
        toolUseId: "exact-context",
        content: "x".repeat(512),
        isError: false,
      },
      { type: "tool-use", id: "bash-1", name: "bash", input: { command: "cat ..." }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "bash-1",
        toolName: "bash",
        content: "out",
        isError: false,
        inferredReads: [
          inferred("/ws/src/both.ts", 2620),
          inferred("/ws/.agents/skills/demo/SKILL.md", 2048),
          inferred("/ws/src/unknown.ts", null),
        ],
        ts: 2,
      },
    ];
    const context = deriveAiSessionContext(activity);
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
        aiSessionContext={context}
        workspaceRoot="/ws"
        onOpenReadFile={vi.fn()}
        onInspectTool={vi.fn()}
      />,
    );
    const list = screen.getByLabelText("Largest files read");
    expect(within(list).getAllByRole("button")).toEqual([
      within(list).getByRole("button", { name: "Open both.ts" }),
    ]);
    expect(within(list).getByText("2 reads")).toBeVisible();
    expect(within(list).getByText("≈ 5.0 KB")).toHaveAttribute("aria-hidden", "true");
    const mixed = /5\.0 KB\. Includes an estimate/;
    expect(within(list).getByText(mixed)).not.toHaveAttribute("aria-hidden");
    const rowSize = within(list).getByText("≈ 5.0 KB").parentElement!;
    fireEvent.focus(rowSize);
    expect(document.querySelector(".cockpit-read-size-tooltip")).toHaveTextContent(mixed);
    fireEvent.keyDown(rowSize, { key: "Escape" });
    expect(document.querySelector(".cockpit-read-size-tooltip")).toBeNull();
    const totals = within(screen.getByLabelText("Largest files read totals"));
    expect(totals.getByText("1 read size unavailable")).toBeVisible();
    fireEvent.mouseEnter(totals.getByText("Total ≈ 5.0 KB").parentElement!);
    expect(document.querySelector(".cockpit-read-size-tooltip")).toHaveTextContent(
      "Exact: 2.4 KB. Estimated: 2.6 KB.",
    );
    const skills = within(
      screen.getByRole("heading", { name: "Context files read" }).closest("section")!,
    );
    expect(skills.getByRole("button", { name: "Open demo" })).toBeVisible();
    expect(skills.getByText("≈ 2.5 KB")).toBeVisible();
    const contextTotals = within(screen.getByLabelText("Context files read totals"));
    expect(contextTotals.getByText("1 item")).toBeVisible();
    expect(contextTotals.getByText(/Total 2\.5 KB\. Includes an estimate/)).toHaveTextContent(
      "Exact: 512 B. Estimated: 2.0 KB.",
    );
  });

  it("keeps exact-only widgets unchanged when no inferred reads exist", () => {
    const activity = [read("large", "/ws/src/large.ts", MIN_LARGEST_FILE_READ_BYTES + 880)];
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
    const totals = screen.getByLabelText("Largest files read totals");
    expect(totals).toHaveTextContent(expectedSizeLabel(MIN_LARGEST_FILE_READ_BYTES + 880));
    expect(totals).not.toHaveTextContent("≈");
  });
});
