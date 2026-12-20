import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CockpitGeneralWidgets } from "../features/cockpit/ui/CockpitGeneralWidgets";
import { deriveAiSessionContext } from "../shared/aiSessionContext";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { MIN_LARGEST_FILE_READ_BYTES } from "../features/cockpit/domain/fileReadCutoff";
import { expectedSizeLabel, qualifyingResultBytes } from "./factories/cockpitIndicatorCutoffs";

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
  it("renders exactly five header wrenches with own-list guards, hiding them without source", () => {
    const activity = [read("large", "/ws/file.txt", MIN_LARGEST_FILE_READ_BYTES + 880)];
    const onAnalyze = vi.fn();
    const props = {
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
      analysisAction: { visible: true, disabledReason: null, onAnalyze },
    };
    const view = render(<CockpitGeneralWidgets {...props} />);
    expect(screen.getAllByRole("button", { name: /^Analyze / })).toHaveLength(5);
    const files = screen.getByRole("button", { name: "Analyze largest files read" });
    expect(files).not.toBeDisabled();
    fireEvent.click(files);
    expect(onAnalyze).toHaveBeenCalledWith("largestFileReads");
    for (const name of [
      "context files read",
      "longest lasting tool calls",
      "largest tool results",
      "failed tool calls",
    ])
      expect(screen.getByRole("button", { name: `Analyze ${name}` })).toBeDisabled();
    view.rerender(
      <CockpitGeneralWidgets
        {...props}
        analysisAction={{ ...props.analysisAction, disabledReason: "Load a workspace" }}
      />,
    );
    expect(screen.getByRole("button", { name: "Analyze largest files read" })).toBeDisabled();
    view.rerender(
      <CockpitGeneralWidgets
        {...props}
        analysisAction={{ ...props.analysisAction, visible: false }}
      />,
    );
    expect(screen.queryAllByRole("button", { name: /^Analyze / })).toHaveLength(0);
  });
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
  it("projects complete session Total on the sampled cadence, preserving Unknown and real overcoverage", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.setSystemTime(60_000_000);
    const activity: PiRpcActivityEntry[] = [
      { type: "user-input", text: "tail", ts: 47_318_803 },
      { type: "text", delta: "last", ts: 54_627_787 },
    ];
    const props = {
      piRpcActivityLog: activity,
      activityRange: {
        sessionId: "authored",
        stopMessageId: null,
        complete: true,
        startMs: 1000,
        endMs: 54_627_787,
        activityCount: 2400,
      },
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
      timing: {
        totals: { wait: 600_000, stream: 0, tool: 0, idle: 0 },
        observed: true,
        phase: null,
        boundaryAt: 0,
        modelPhase: null,
        pendingIdle: null,
      },
    };
    const view = render(<CockpitGeneralWidgets {...props} />);
    const original = within(screen.getByLabelText("Timing breakdown"));
    expect(original.getByText("Total").nextElementSibling?.textContent).toBe("15h 10m");
    expect(original.getByText("Unknown").nextElementSibling?.textContent).toBe("15h 00m");
    expect(original.getByText("Model wait").nextElementSibling?.textContent).toBe("10m 00s");
    expect(screen.queryByText(/Timing breakdown differs/)).toBeNull();
    view.rerender(
      <CockpitGeneralWidgets {...props} activityRange={{ ...props.activityRange, endMs: 2000 }} />,
    );
    act(() => vi.advanceTimersByTime(9999));
    expect(screen.queryByText(/Timing breakdown differs/)).toBeNull();
    expect(original.getByText("Total").nextElementSibling?.textContent).toBe("15h 10m");
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText(/Timing breakdown differs/)).toHaveTextContent(
      "Timing breakdown differs from total by 9m 59s (59900.0%).",
    );
    expect(original.getByText("Total").nextElementSibling?.textContent).toBe("1s");
    expect(screen.queryByText("Unknown")).toBeNull();
    view.rerender(<CockpitGeneralWidgets {...props} activityRange={undefined} />);
    act(() => vi.advanceTimersByTime(10000));
    expect(original.getByText("Total").nextElementSibling?.textContent).toBe("—");
    expect(screen.queryByText(/Timing breakdown differs/)).toBeNull();
    expect(original.getByText("Model wait").nextElementSibling?.textContent).toBe("10m 00s");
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
      expect(
        within(files as HTMLElement).getByText(
          "Read files 5 KB or larger, ranked by aggregate exact bytes.",
        ),
      ).toBeTruthy();
      expect(screen.getByText("Skills and Pivan task/epic files read.")).toBeTruthy();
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
        expect(files.textContent).toContain(
          "File reads exist, but none are 5 KB or larger with exact size data.",
        );
      }
      const tools = document.querySelector(".task-cockpit-largest-results-widget")!;
      expect(tools.textContent).toContain("tool results 5 KB or larger");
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

  it("renders inferred Bash reads as tagged rows with approximate sizes and separate totals", () => {
    const inferred = (path: string, bytes: number | null) => ({
      path,
      command: "cat" as const,
      startLine: null,
      endLine: null,
      bytes,
      lines: bytes === null ? null : 10,
    });
    const activity: PiRpcActivityEntry[] = [
      read("exact", "/ws/src/both.ts", MIN_LARGEST_FILE_READ_BYTES + 880),
      { type: "tool-use", id: "bash-1", name: "bash", input: { command: "cat ..." }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "bash-1",
        toolName: "bash",
        content: "out",
        isError: false,
        inferredReads: [
          inferred("/ws/src/both.ts", 9000),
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
    const rows = within(list).getAllByRole("button");
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Open both.ts (inferred)",
      "Open both.ts",
    ]);
    const tag = within(rows[0]).getByText("Inferred");
    expect(tag.getAttribute("title")).toBe(
      "Estimated from a Bash command; size from the file and line range.",
    );
    expect(within(rows[1]).queryByText("Inferred")).toBeNull();
    const rowMeta = [...list.querySelectorAll(".task-cockpit-result-size-badge")].map(
      (badge) => badge.textContent,
    );
    expect(rowMeta).toEqual(["≈ 8.8 KB", expectedSizeLabel(MIN_LARGEST_FILE_READ_BYTES + 880)]);
    const totals = screen.getByLabelText("Largest files read totals").textContent;
    expect(totals).toContain("2 shown");
    expect(totals).toContain(`Total ${expectedSizeLabel(MIN_LARGEST_FILE_READ_BYTES + 880)}`);
    expect(totals).toContain("≈ 8.8 KB inferred · 1 size unavailable");
    expect(screen.getByText("Read files 5 KB or larger, ranked by aggregate size.")).toBeTruthy();

    const skills = document.querySelector(".task-cockpit-skills-widget") as HTMLElement;
    expect(within(skills).getByText("Skills and Pivan task/epic files read.")).toBeTruthy();
    expect(within(skills).getByRole("button", { name: "Open demo (inferred)" })).toBeTruthy();
    expect(within(skills).getByText("≈ 2.0 KB")).toBeTruthy();
    const contextTotals = screen.getByLabelText("Context files read totals").textContent;
    expect(contextTotals).toContain("1 item");
    expect(contextTotals).toContain("≈ 2.0 KB inferred");
    expect(contextTotals).not.toContain("Total");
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
    expect(screen.queryByText("Inferred")).toBeNull();
    expect(screen.getByLabelText("Largest files read totals").textContent).not.toContain(
      "inferred",
    );
    expect(
      screen.getByText("Read files 5 KB or larger, ranked by aggregate exact bytes."),
    ).toBeTruthy();
  });
});
