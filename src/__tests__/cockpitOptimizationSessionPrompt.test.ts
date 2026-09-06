import { describe, expect, it } from "vitest";
import { buildCockpitOptimizationSessionPrompt } from "../lib/cockpitOptimizationSessionPrompt";
import type { AiSessionContext } from "../lib/aiSessionContext";
import type { PiSessionStatusSnapshot } from "../lib/piSessionStatus";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

function emptyContext(overrides: Partial<AiSessionContext> = {}): AiSessionContext {
  return {
    messages: [],
    latestAssistantMessage: null,
    failedToolCalls: [],
    contextLoads: [],
    contextLoadTotalSize: {
      availableReads: 0,
      unavailableReads: 0,
      lines: 0,
      chars: 0,
      bytes: 0,
      label: "size unavailable",
    },
    markdownReads: [],
    markdownReadTotalSize: {
      availableReads: 0,
      unavailableReads: 0,
      lines: 0,
      chars: 0,
      bytes: 0,
      label: "size unavailable",
    },
    ...overrides,
  };
}

const statusSnapshot: PiSessionStatusSnapshot = {
  status: "idle",
  currentModel: "openai/gpt-5.5",
  currentThinkingLevel: "high",
  contextPct: 42,
  turnCount: 3,
  sessionCost: 0.42,
};

describe("buildCockpitOptimizationSessionPrompt", () => {
  it("builds a bounded routed evidence prompt from General widget models", () => {
    const largeResultBody = `${"x".repeat(600)} SECRET_AFTER_BOUNDARY ${"y".repeat(600)}`;
    const activityLog: PiRpcActivityEntry[] = [
      { type: "status", status: "connected", ts: 1_000 },
      { type: "tool-use", id: "bash-1", name: "bash", input: { command: "npm test" }, ts: 2_000 },
      {
        type: "tool-result",
        toolUseId: "bash-1",
        toolName: "bash",
        content: largeResultBody,
        isError: false,
        exactResultBytes: 4096,
        durationMs: 8_000,
        ts: 10_000,
      },
      {
        type: "tool-use",
        id: "read-1",
        name: "read",
        input: { path: "/ws/src/App.tsx" },
        ts: 11_000,
      },
      {
        type: "tool-result",
        toolUseId: "read-1",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "",
        isError: false,
        readSize: { lines: 80, chars: 3072, bytes: 3072, label: "80 lines · 3072 chars · 3 KB" },
        ts: 12_000,
      },
    ];
    const aiSessionContext = emptyContext({
      failedToolCalls: [
        {
          id: "failed-1",
          name: "bash",
          summary: "npm run lint",
          result: "exit code 1: lint failed",
          ts: 13_000,
        },
      ],
      contextLoads: [
        {
          kind: "skill",
          name: "rh-task",
          path: "/ws/.agents/skills/rh-task/SKILL.md",
          readCount: 2,
          lastReadTs: 14_000,
          size: {
            availableReads: 2,
            unavailableReads: 0,
            lines: 120,
            chars: 8192,
            bytes: 8192,
            label: "8 KB",
          },
        },
      ],
      contextLoadTotalSize: {
        availableReads: 2,
        unavailableReads: 0,
        lines: 120,
        chars: 8192,
        bytes: 8192,
        label: "8 KB",
      },
    });

    const result = buildCockpitOptimizationSessionPrompt({
      activityLog,
      aiSessionContext,
      statusSnapshot,
      workspaceRoot: "/ws",
      taskPath: "/ws/epics/E0007-repohub-gui/T800-cockpit-general-optimization-session-button",
      rawSessionPath: "/Users/example/.pi/sessions/session-123.jsonl",
    });

    expect(result.hasUsefulEvidence).toBe(true);
    expect(result.evidenceCounts).toEqual({
      longestToolCalls: 2,
      largestToolResults: 1,
      failedToolCalls: 1,
      largestFileReads: 1,
      contextLoads: 1,
    });
    expect(result.prompt).toContain("Cockpit → General");
    expect(result.prompt).toContain("Default justified optimization follow-ups to E0001");
    expect(result.prompt).toContain("including Pivan GUI/source and shared harness/process/rules");
    expect(result.prompt).toContain(
      "Treat the summarized General evidence as the main signal, then inspect the raw Pi session file",
    );
    expect(result.prompt).toContain(
      "Raw Pi session file: /Users/example/.pi/sessions/session-123.jsonl",
    );
    expect(result.prompt).toContain("### Longest tool calls");
    expect(result.prompt).toContain("### Largest tool results");
    expect(result.prompt).toContain("### Failed tool calls");
    expect(result.prompt).toContain("### Largest files read");
    expect(result.prompt).toContain("### Context/Pivan files read");
    expect(result.prompt).toContain("src/App.tsx");
    expect(result.prompt).toContain("rh-task");
    expect(result.prompt).not.toContain("SECRET_AFTER_BOUNDARY");
  });

  it.each([
    "/ws/epics/E0001-harness-improvements/T166-routing",
    "/ws/epics/E0005-pivan/T864-rust-ci",
    "/ws/epics/E0007-repohub-gui/T800-optimization",
    null,
  ])("keeps default routing independent of source task %s", (taskPath) => {
    const { prompt } = buildCockpitOptimizationSessionPrompt({
      activityLog: [],
      aiSessionContext: emptyContext(),
      statusSnapshot,
      workspaceRoot: "/ws",
      taskPath,
      rawSessionPath: null,
    });
    const policy = prompt.split("### Session metrics")[0];

    expect(policy).toContain(
      "Default justified optimization follow-ups to E0001 in the selected workspace",
    );
    expect(policy).toContain(
      "including Pivan GUI/source and shared harness/process/rules findings",
    );
    expect(policy).toContain("Do not infer the destination from the source task's epic");
    expect(policy).not.toContain("E0007");
    expect(policy).not.toContain("E0005");
    expect(policy).not.toContain("Route Pivan GUI/source implementation findings");
    expect(policy).not.toContain("Route shared Pivan harness/process/rules findings");
    expect(policy).toContain(
      "Honor an explicit operator destination override after normal epic resolution",
    );
    expect(policy).toContain(
      "Verify the default or explicit target exists and is unambiguous in the selected workspace",
    );
    expect(policy).toContain(
      "otherwise ask for clarification, without inventing paths or creating an epic",
    );
    expect(policy).toContain(
      "Task destination does not change implementation repository ownership",
    );
    expect(policy).toContain(
      "resolve the source repo separately using the epic repo catalog and task evidence",
    );
  });

  it("preserves evidence, bounded analysis, candidate and approval safeguards", () => {
    const { prompt } = buildCockpitOptimizationSessionPrompt({
      activityLog: [],
      aiSessionContext: emptyContext(),
      statusSnapshot,
      workspaceRoot: "/ws",
      taskPath: null,
      rawSessionPath: null,
    });

    expect(prompt).toContain("one actionable optimization task is justified by default");
    expect(prompt).toContain("create more only when explicitly authorized by the operator");
    expect(prompt).toContain(
      "Do not mine the raw transcript for unrelated optimization candidates",
    );
    expect(prompt).toContain("pick the highest-impact issue");
    expect(prompt).toContain(
      "If evidence is insufficient, ask a clarifying question or stop; do not invent a task",
    );
    expect(prompt).toContain("Do not implement optimizations inline in this analysis session");
    expect(prompt).toContain(
      "operator-created E0001 tasks require target layer and preliminary cost",
    );
    expect(prompt).toContain(
      "automatic E0001 proposals require operator approval before activation or implementation",
    );
    expect(prompt).toContain(
      "These metrics and the raw reference describe the source session at launch",
    );
  });

  it("falls back to hydrate refs for the raw session file path", () => {
    const result = buildCockpitOptimizationSessionPrompt({
      activityLog: [
        {
          type: "tool-use",
          id: "read-1",
          name: "read",
          input: { path: "/ws/src/App.tsx" },
          ts: 1_000,
          hydrateRef: { sessionPath: "/Users/example/.pi/sessions/resumed.jsonl" },
        },
      ],
      aiSessionContext: emptyContext(),
      statusSnapshot,
      workspaceRoot: "/ws",
      taskPath: null,
      rawSessionPath: null,
    });

    expect(result.prompt).toContain(
      "Raw Pi session file: /Users/example/.pi/sessions/resumed.jsonl",
    );
  });

  it("marks empty status-only evidence as sparse", () => {
    const result = buildCockpitOptimizationSessionPrompt({
      activityLog: [{ type: "status", status: "connected", ts: 1_000 }],
      aiSessionContext: emptyContext(),
      statusSnapshot: {
        status: "connected",
        currentModel: null,
        currentThinkingLevel: null,
        contextPct: 0,
        turnCount: 0,
        sessionCost: 0,
      },
      workspaceRoot: "/ws",
      taskPath: null,
      rawSessionPath: null,
    });

    expect(result.hasUsefulEvidence).toBe(false);
    expect(result.prompt).toContain(
      "Evidence appears sparse; treat this as a clarification-only prompt unless the operator provides more context",
    );
    expect(result.prompt).toContain("Default justified optimization follow-ups to E0001");
    expect(result.prompt).toContain(
      "Raw Pi session file: reference not recorded in source-session metadata",
    );
    expect(result.prompt).toContain("Filesystem access has not been checked");
  });
});
