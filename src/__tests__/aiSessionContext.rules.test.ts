import { describe, expect, it } from "vitest";
import { deriveAiSessionContext } from "../shared/aiSessionContext";
import type { PiRpcActivityEntry } from "../shared/piActivity";

describe("deriveAiSessionContext", () => {
  it("tracks actual bundled/helper/custom/legacy reads without treating discovery as loading", () => {
    const root =
      "/Users/example/Library/Application Support/com.pivan.app/harness-skills/digest/.agents/skills";
    const paths = [
      `${root}/task/SKILL.md`,
      `${root}/task/task-state.md`,
      "/workspace/.agents/skills/custom/SKILL.md",
      "/legacy/.agents/skills/rh-task/SKILL.md",
      "/docs/skills/rh-task/SKILL.md",
    ];
    const discovery: PiRpcActivityEntry = {
      type: "text",
      delta: `<available_skills>${paths.join(" ")}</available_skills>`,
      ts: 1,
    };
    expect(deriveAiSessionContext([discovery]).contextLoads).toEqual([]);
    const reads: PiRpcActivityEntry[] = paths.map((filePath, index) => ({
      type: "tool-result",
      toolUseId: `read-${index}`,
      toolName: "read",
      filePath,
      content: "read bytes",
      isError: false,
      ts: index + 2,
      readSize: { lines: 2, chars: 10, bytes: 10, label: "2 lines" },
    }));
    const result = deriveAiSessionContext([discovery, ...reads]);
    expect(result.contextLoads.map((load) => load.path).sort()).toEqual(paths.slice(0, 4).sort());
    expect(result.contextLoads).toContainEqual(
      expect.objectContaining({
        name: "task/task-state.md",
        path: paths[1],
        readCount: 1,
        size: expect.objectContaining({ lines: 2, chars: 10, bytes: 10 }),
      }),
    );
    expect(result.markdownReads.map((read) => read.path)).toEqual([paths[4]]);
  });

  it("derives latest assistant message, thinking messages, failed tools, commands, and deduped context reads", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "text", delta: "First assistant reply", ts: 1000 },
      { type: "thinking", delta: "Reasoning trace", ts: 1001, complete: true },
      {
        type: "tool-use",
        id: "read-skill",
        name: "read",
        input: { path: "/ws/.agents/skills/rh-gh-git/SKILL.md" },
        ts: 1002,
      },
      {
        type: "tool-result",
        toolUseId: "read-skill",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-gh-git/SKILL.md",
        content: "skill",
        isError: false,
        resultMeta: "10 lines",
        ts: 1003,
      },
      {
        type: "tool-use",
        id: "read-command",
        name: "read",
        input: { path: "/ws/.agents/commands/rh-task-state.md" },
        ts: 1004,
      },
      {
        type: "tool-result",
        toolUseId: "read-command",
        toolName: "read",
        filePath: "/ws/.agents/commands/rh-task-state.md",
        content: "command",
        isError: false,
        resultMeta: "20 lines",
        ts: 1005,
      },
      {
        type: "tool-use",
        id: "bash-fail",
        name: "bash",
        input: { command: "npm test" },
        ts: 1006,
      },
      {
        type: "tool-result",
        toolUseId: "bash-fail",
        toolName: "bash",
        content: "bash: npm: command not found",
        isError: true,
        ts: 1007,
      },
      { type: "text", delta: "Latest assistant reply", ts: 1008 },
    ];

    const context = deriveAiSessionContext(log);

    expect(context.latestAssistantMessage?.body).toBe("Latest assistant reply");
    expect(context.messages.map((message) => message.kind)).toEqual([
      "assistant",
      "thinking",
      "assistant",
    ]);
    expect(context.wastedToolCalls).toEqual([
      expect.objectContaining({ name: "bash", summary: "npm test" }),
    ]);
    expect(context.contextLoads).toEqual([
      expect.objectContaining({
        kind: "command",
        name: "rh-task-state",
        readCount: 1,
        size: expect.objectContaining({ label: "7 B" }),
      }),
      expect.objectContaining({
        kind: "skill",
        name: "rh-gh-git",
        readCount: 1,
        size: expect.objectContaining({ label: "5 B" }),
      }),
    ]);
  });

  it("recovers failed tool-call input from streaming args when the full tool-use is blocked", () => {
    const boundaryError =
      "Blocked by Pivan tool boundary: this tool call targets a broad or macOS app-data/privacy root (/Users/example/Library).";
    const command = 'ls "/Users/example/Library/Application Support"';
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "bash-boundary",
        name: "bash",
        partialArgs: JSON.stringify({ command }),
        ts: 100,
      },
      {
        type: "tool-result",
        toolUseId: "bash-boundary",
        toolName: "bash",
        content: boundaryError,
        isError: true,
        ts: 101,
      },
    ];

    const context = deriveAiSessionContext(log);

    expect(context.wastedToolCalls).toHaveLength(1);
    expect(context.wastedToolCalls[0]).toEqual(
      expect.objectContaining({
        id: "bash-boundary",
        name: "bash",
        summary: command,
        result: boundaryError,
        input: { command },
      }),
    );
  });

  it("detects startup, canonical agent command, core AGENTS, and skill docs from nested config paths", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-use",
        id: "plugin-command",
        name: "read",
        input: {
          path: "/Users/eyeone/.claude/plugins/marketplaces/claude-plugins-official/plugins/code-review/commands/code-review.md",
        },
        ts: 10,
      },
      {
        type: "tool-use",
        id: "pi-command",
        name: "read",
        input: { file_path: "/Users/eyeone/.pi/commands/session-audit.md" },
        ts: 11,
      },
      {
        type: "tool-use",
        id: "agent-command",
        name: "read",
        input: { file_path: "/workspace/.agents/commands/rh-hygiene.md" },
        ts: 11.5,
      },
      {
        type: "compact",
        id: "tool-result:startup-skill:12",
        title: "Result: read",
        originalType: "tool-result",
        toolUseId: "startup-skill",
        toolName: "read",
        filePath: "/Users/eyeone/.pi/agent/skills/agent-skill/ast-grep/skills/ast-grep/SKILL.md",
        isError: false,
        resultMeta: "42 lines",
        ts: 12,
      },
      {
        type: "tool-use",
        id: "agents-md",
        name: "read",
        input: { path: "/workspace/AGENTS.md" },
        ts: 12.5,
      },
      {
        type: "tool-use",
        id: "generic-read",
        name: "read",
        input: { path: "/workspace/src/commands/not-a-slash-command.ts" },
        ts: 13,
      },
      {
        type: "tool-use",
        id: "generic-skill-folder",
        name: "read",
        input: { path: "/workspace/src/skills/example/SKILL.md" },
        ts: 14,
      },
    ]);

    expect(context.contextLoads).toEqual([
      expect.objectContaining({ kind: "skill", name: "AGENTS.md", readCount: 1 }),
      expect.objectContaining({ kind: "skill", name: "ast-grep", readCount: 1 }),
      expect.objectContaining({ kind: "command", name: "rh-hygiene", readCount: 1 }),
      expect.objectContaining({ kind: "command", name: "session-audit", readCount: 1 }),
      expect.objectContaining({ kind: "command", name: "code-review", readCount: 1 }),
    ]);
    expect(
      context.contextLoads.some((load) => load.path === "/workspace/src/skills/example/SKILL.md"),
    ).toBe(false);
  });

  it("classifies skill helper Markdown files under recognized skill roots", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-result",
        toolUseId: "task-state-1",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-task/task-state.md",
        content: "task state",
        isError: false,
        readSize: { lines: 1, chars: 10, bytes: 10, label: "1 line · 10 chars" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "task-state-2",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-task/task-state.md",
        content: "task state again",
        isError: false,
        readSize: { lines: 1, chars: 12, bytes: 12, label: "1 line · 12 chars" },
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "task-lifecycle",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-task/task-lifecycle.md",
        content: "lifecycle",
        isError: false,
        readSize: { lines: 1, chars: 9, bytes: 9, label: "1 line · 9 chars" },
        ts: 3,
      },
      {
        type: "compact",
        id: "tool-result:nested-helper:4",
        title: "Result: read",
        originalType: "tool-result",
        toolUseId: "nested-helper",
        toolName: "read",
        filePath: "/ws/.pi/agent/skills/agent-skill/ast-grep/skills/ast-grep/notes.md",
        isError: false,
        readSize: { lines: 1, chars: 5, bytes: 5, label: "1 line · 5 chars" },
        ts: 4,
      },
      {
        type: "tool-use",
        id: "startup-helper",
        name: "read",
        input: { path: "/ws/.claude/skills/example/reference.md" },
        ts: 5,
      },
      {
        type: "tool-result",
        toolUseId: "generic-helper",
        toolName: "read",
        filePath: "/workspace/src/skills/example/task-state.md",
        content: "generic helper",
        isError: false,
        readSize: { lines: 1, chars: 14, bytes: 14, label: "1 line · 14 chars" },
        ts: 6,
      },
      {
        type: "tool-result",
        toolUseId: "plugins-json",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-task/plugins.json",
        content: "{}",
        isError: false,
        readSize: { lines: 1, chars: 2, bytes: 2, label: "1 line · 2 chars" },
        ts: 7,
      },
    ]);

    expect(context.contextLoads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "skill",
          name: "rh-task/task-state.md",
          path: "/ws/.agents/skills/rh-task/task-state.md",
          readCount: 2,
          size: expect.objectContaining({ bytes: 22, label: "22 B" }),
        }),
        expect.objectContaining({
          kind: "skill",
          name: "rh-task/task-lifecycle.md",
          path: "/ws/.agents/skills/rh-task/task-lifecycle.md",
          readCount: 1,
        }),
        expect.objectContaining({
          kind: "skill",
          name: "ast-grep/notes.md",
          path: "/ws/.pi/agent/skills/agent-skill/ast-grep/skills/ast-grep/notes.md",
          readCount: 1,
        }),
        expect.objectContaining({
          kind: "skill",
          name: "example/reference.md",
          path: "/ws/.claude/skills/example/reference.md",
          readCount: 1,
          size: expect.objectContaining({ unavailableReads: 1, label: "size unavailable" }),
        }),
      ]),
    );
    expect(context.contextLoads.some((load) => load.path.includes("/src/skills/"))).toBe(false);
    expect(context.contextLoads.some((load) => load.path.endsWith("/plugins.json"))).toBe(false);
    expect(context.markdownReads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/workspace/src/skills/example/task-state.md" }),
      ]),
    );
    expect(context.markdownReads.some((read) => read.path.endsWith("/rh-task/task-state.md"))).toBe(
      false,
    );
  });

  it("classifies canonical Pivan task and epic files as path-scoped context loads", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-result",
        toolUseId: "checklist",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/checklist.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 10, bytes: 10, label: "1 line · 10 chars" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "trace",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/trace.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 20, bytes: 20, label: "1 line · 20 chars" },
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "friction",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/friction.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 30, bytes: 30, label: "1 line · 30 chars" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "plan-1",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 40, bytes: 40, label: "1 line · 40 chars" },
        ts: 4,
      },
      {
        type: "compact",
        id: "tool-result:plan-1:5",
        title: "Result: read",
        originalType: "tool-result",
        toolUseId: "plan-1",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/plan.md",
        isError: false,
        readSize: { lines: 1, chars: 40, bytes: 40, label: "1 line · 40 chars" },
        ts: 5,
      },
      {
        type: "tool-result",
        toolUseId: "plan-2",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0745-other/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 50, bytes: 50, label: "1 line · 50 chars" },
        ts: 6,
      },
      {
        type: "tool-result",
        toolUseId: "tech-spec",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/tech-spec.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 60, bytes: 60, label: "1 line · 60 chars" },
        ts: 7,
      },
      {
        type: "tool-result",
        toolUseId: "kanban",
        toolName: "read",
        filePath:
          "/ws/epics/E0013-ai-garmin-connect-trainer/T0090-document-developer-process-guardrails/kanban.json",
        content: "{}",
        isError: false,
        readSize: { lines: 1, chars: 2, bytes: 2, label: "1 line · 2 chars" },
        ts: 7.5,
      },
      {
        type: "tool-result",
        toolUseId: "epic",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/epic.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 70, bytes: 70, label: "1 line · 70 chars" },
        ts: 8,
      },
      {
        type: "tool-result",
        toolUseId: "index",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/INDEX.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 80, bytes: 80, label: "1 line · 80 chars" },
        ts: 9,
      },
      {
        type: "tool-result",
        toolUseId: "readme",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/README.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 90, bytes: 90, label: "1 line · 90 chars" },
        ts: 10,
      },
      {
        type: "tool-result",
        toolUseId: "content-plan",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/content/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 100, bytes: 100, label: "1 line · 100 chars" },
        ts: 11,
      },
      {
        type: "tool-result",
        toolUseId: "content-kanban",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/content/kanban.json",
        content: "{}",
        isError: false,
        readSize: { lines: 1, chars: 2, bytes: 2, label: "1 line · 2 chars" },
        ts: 11.5,
      },
      {
        type: "tool-result",
        toolUseId: "failed-pivan",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/trace.md",
        content: "missing",
        isError: true,
        ts: 12,
      },
    ]);

    expect(context.contextLoads).toHaveLength(9);
    expect(context.contextLoads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "pivan file", name: "checklist.md" }),
        expect.objectContaining({ kind: "pivan file", name: "trace.md" }),
        expect.objectContaining({ kind: "pivan file", name: "friction.md" }),
        expect.objectContaining({ kind: "pivan file", name: "tech-spec.md" }),
        expect.objectContaining({
          kind: "pivan file",
          name: "kanban.json",
          path: "/ws/epics/E0013-ai-garmin-connect-trainer/T0090-document-developer-process-guardrails/kanban.json",
        }),
        expect.objectContaining({ kind: "pivan file", name: "epic.md" }),
        expect.objectContaining({ kind: "pivan file", name: "INDEX.md" }),
        expect.objectContaining({
          kind: "pivan file",
          name: "plan.md",
          path: "/ws/epics/E0007-repohub-gui/T0744-context/plan.md",
          readCount: 1,
          size: expect.objectContaining({ bytes: 40, label: "40 B" }),
        }),
        expect.objectContaining({
          kind: "pivan file",
          name: "plan.md",
          path: "/ws/epics/E0007-repohub-gui/T0745-other/plan.md",
          readCount: 1,
          size: expect.objectContaining({ bytes: 50, label: "50 B" }),
        }),
      ]),
    );
    expect(context.contextLoads.some((load) => load.path.endsWith("/README.md"))).toBe(false);
    expect(context.contextLoads.some((load) => load.path.endsWith("/content/plan.md"))).toBe(false);
    expect(context.contextLoads.some((load) => load.path.endsWith("/content/kanban.json"))).toBe(
      false,
    );
    expect(context.markdownReads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/ws/epics/E0007-repohub-gui/README.md" }),
        expect.objectContaining({
          path: "/ws/epics/E0007-repohub-gui/T0744-context/content/plan.md",
        }),
      ]),
    );
  });

  it("aggregates repeated Pivan file reads by concrete path", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-result",
        toolUseId: "plan-1",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 10, bytes: 10, label: "1 line · 10 chars" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "plan-2",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 2, chars: 20, bytes: 20, label: "2 lines · 20 chars" },
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "plan-other",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0745-other/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 3, chars: 30, bytes: 30, label: "3 lines · 30 chars" },
        ts: 3,
      },
    ]);

    expect(context.contextLoads).toHaveLength(2);
    expect(context.contextLoads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/ws/epics/E0007-repohub-gui/T0744-context/plan.md",
          readCount: 2,
          size: expect.objectContaining({ bytes: 30, label: "30 B" }),
        }),
        expect.objectContaining({
          path: "/ws/epics/E0007-repohub-gui/T0745-other/plan.md",
          readCount: 1,
          size: expect.objectContaining({ bytes: 30, label: "30 B" }),
        }),
      ]),
    );
  });

  it("aggregates exact read-size metadata across deduped context reads", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-use",
        id: "read-skill-1",
        name: "read",
        input: { path: "/ws/.claude/skills/rh-gh-git/SKILL.md" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "read-skill-1",
        toolName: "read",
        filePath: "/ws/.claude/skills/rh-gh-git/SKILL.md",
        content: "",
        isError: false,
        resultMeta: "2 lines · 11 chars",
        readSize: { lines: 2, chars: 11, bytes: 1536, label: "2 lines · 11 chars · 1.5 KB" },
        ts: 2,
      },
      {
        type: "compact",
        id: "tool-result:read-skill-1:2",
        title: "Result: read",
        originalType: "tool-result",
        toolUseId: "read-skill-1",
        toolName: "read",
        filePath: "/ws/.claude/skills/rh-gh-git/SKILL.md",
        isError: false,
        resultMeta: "2 lines · 11 chars",
        readSize: { lines: 2, chars: 11, bytes: 11, label: "2 lines · 11 chars" },
        ts: 3,
      },
      {
        type: "tool-use",
        id: "read-skill-2",
        name: "read",
        input: { path: "/ws/.claude/skills/rh-gh-git/SKILL.md" },
        ts: 4,
      },
      {
        type: "tool-result",
        toolUseId: "read-skill-2",
        toolName: "read",
        filePath: "/ws/.claude/skills/rh-gh-git/SKILL.md",
        content: "abc",
        isError: false,
        ts: 5,
      },
    ]);

    expect(context.contextLoads).toEqual([
      expect.objectContaining({
        kind: "skill",
        name: "rh-gh-git",
        readCount: 2,
        size: expect.objectContaining({
          availableReads: 2,
          unavailableReads: 0,
          lines: 3,
          chars: 14,
          bytes: 1539,
          label: "1.5 KB",
        }),
      }),
    ]);
    expect(context.contextLoadTotalSize).toEqual(
      expect.objectContaining({
        availableReads: 2,
        unavailableReads: 0,
        bytes: 1539,
        label: "1.5 KB",
      }),
    );
  });

  it("marks context read size unavailable when only tool-use or inexact compact metadata exists", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-use",
        id: "read-command-started",
        name: "read",
        input: { path: "/ws/.claude/commands/rh-task.md" },
        ts: 1,
      },
      {
        type: "compact",
        id: "tool-result:read-skill:2",
        title: "Result: read",
        originalType: "tool-result",
        toolUseId: "read-skill",
        toolName: "read",
        filePath: "/ws/.claude/skills/rh-gh-git/SKILL.md",
        isError: false,
        resultMeta: "42 lines",
        ts: 2,
      },
    ]);

    expect(context.contextLoads).toEqual([
      expect.objectContaining({
        kind: "skill",
        name: "rh-gh-git",
        readCount: 1,
        size: expect.objectContaining({ label: "size unavailable", unavailableReads: 1 }),
      }),
      expect.objectContaining({
        kind: "command",
        name: "rh-task",
        readCount: 1,
        size: expect.objectContaining({ label: "size unavailable", unavailableReads: 1 }),
      }),
    ]);
  });

  it("derives successful Markdown reads while excluding context docs, failed reads, and duplicates", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-use",
        id: "read-md-1",
        name: "read",
        input: { path: "/ws/tasks/T0001/plan.md" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "read-md-1",
        toolName: "read",
        filePath: "/ws/tasks/T0001/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 2, chars: 12, bytes: 12, label: "2 lines · 12 chars" },
        resultMeta: "2 lines · 12 chars",
        ts: 2,
      },
      {
        type: "compact",
        id: "tool-result:read-md-1:3",
        title: "Result: read",
        originalType: "tool-result",
        toolUseId: "read-md-1",
        toolName: "read",
        filePath: "/ws/tasks/T0001/plan.md",
        isError: false,
        readSize: { lines: 2, chars: 12, bytes: 12, label: "2 lines · 12 chars" },
        ts: 3,
      },
      {
        type: "tool-use",
        id: "read-md-2",
        name: "read",
        input: { path: "/ws/tasks/T0001/checklist.md" },
        ts: 4,
      },
      {
        type: "tool-result",
        toolUseId: "read-md-2",
        toolName: "read",
        filePath: "/ws/tasks/T0001/checklist.md",
        content: "",
        isError: false,
        ts: 5,
      },
      {
        type: "tool-use",
        id: "read-skill",
        name: "read",
        input: { path: "/ws/.claude/skills/rh-gh-git/SKILL.md" },
        ts: 6,
      },
      {
        type: "tool-result",
        toolUseId: "read-skill",
        toolName: "read",
        filePath: "/ws/.claude/skills/rh-gh-git/SKILL.md",
        content: "skill",
        isError: false,
        ts: 7,
      },
      {
        type: "tool-result",
        toolUseId: "read-failed-md",
        toolName: "read",
        filePath: "/ws/tasks/T0001/trace.md",
        content: "missing",
        isError: true,
        ts: 8,
      },
      {
        type: "tool-result",
        toolUseId: "read-ts",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "tsx",
        isError: false,
        ts: 9,
      },
    ]);

    expect(context.markdownReads).toEqual([
      expect.objectContaining({
        name: "checklist.md",
        path: "/ws/tasks/T0001/checklist.md",
        readCount: 1,
        size: expect.objectContaining({ label: "size unavailable", unavailableReads: 1 }),
      }),
      expect.objectContaining({
        name: "plan.md",
        path: "/ws/tasks/T0001/plan.md",
        readCount: 1,
        size: expect.objectContaining({
          availableReads: 1,
          lines: 2,
          chars: 12,
          bytes: 12,
          label: "12 B",
        }),
      }),
    ]);
    expect(context.markdownReadTotalSize).toEqual(
      expect.objectContaining({
        availableReads: 1,
        unavailableReads: 1,
        bytes: 12,
        label: "12 B · 1 size unavailable",
      }),
    );
  });

  it("retains compacted historical message summaries", () => {
    const context = deriveAiSessionContext([
      {
        type: "compact",
        id: "text:1",
        title: "Assistant",
        detail: "Compacted assistant summary",
        originalType: "text",
        meta: "1 line",
        ts: 1,
      },
    ]);

    expect(context.latestAssistantMessage).toEqual(
      expect.objectContaining({ body: "Compacted assistant summary", isCompacted: true }),
    );
  });

  it("falls back to the latest thinking message when no assistant message exists", () => {
    const context = deriveAiSessionContext([
      { type: "thinking", delta: "First thinking trace", complete: true, ts: 1000 },
      { type: "thinking", delta: "Latest thinking trace", complete: true, ts: 1001 },
    ]);

    expect(context.messages).toHaveLength(2);
    expect(context.latestAssistantMessage).toEqual(
      expect.objectContaining({ kind: "thinking", body: "Latest thinking trace" }),
    );
  });

  it("classifies read as read-equivalent for context loads and markdown reads", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-use",
        id: "read-call-md",
        name: "read",
        input: { path: "/ws/tasks/T0001/plan.md" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "read-call-md",
        toolName: "read",
        filePath: "/ws/tasks/T0001/plan.md",
        content: "plan content",
        isError: false,
        readSize: { lines: 3, chars: 15, bytes: 15, label: "3 lines · 15 chars" },
        ts: 2,
      },
      {
        type: "tool-use",
        id: "read-call-skill",
        name: "read",
        input: { file_path: "/ws/.agents/skills/rh-gh-git/SKILL.md" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "read-call-skill",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-gh-git/SKILL.md",
        content: "skill content",
        isError: false,
        readSize: { lines: 2, chars: 12, bytes: 12, label: "2 lines · 12 chars" },
        ts: 4,
      },
      {
        type: "tool-use",
        id: "read-call-command",
        name: "read",
        input: { path: "/ws/.agents/commands/rh-hygiene.md" },
        ts: 5,
      },
      {
        type: "tool-result",
        toolUseId: "read-call-command",
        toolName: "read",
        filePath: "/ws/.agents/commands/rh-hygiene.md",
        content: "command content",
        isError: false,
        readSize: { lines: 5, chars: 30, bytes: 30, label: "5 lines · 30 chars" },
        ts: 6,
      },
    ]);

    expect(context.markdownReads).toEqual([
      expect.objectContaining({
        name: "plan.md",
        path: "/ws/tasks/T0001/plan.md",
        readCount: 1,
        size: expect.objectContaining({ availableReads: 1, bytes: 15 }),
      }),
    ]);
    expect(context.contextLoads).toEqual([
      expect.objectContaining({ kind: "command", name: "rh-hygiene", readCount: 1 }),
      expect.objectContaining({ kind: "skill", name: "rh-gh-git", readCount: 1 }),
    ]);
    expect(context.markdownReadTotalSize).toEqual(
      expect.objectContaining({ availableReads: 1, bytes: 15 }),
    );
    expect(context.contextLoadTotalSize).toEqual(
      expect.objectContaining({ availableReads: 2, bytes: 42 }),
    );
  });

  it("excludes failed read and non-read custom tools from context/markdown reads", () => {
    const context = deriveAiSessionContext([
      {
        type: "tool-use",
        id: "read-call-fail",
        name: "read",
        input: { path: "/ws/tasks/T0001/trace.md" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "read-call-fail",
        toolName: "read",
        filePath: "/ws/tasks/T0001/trace.md",
        content: "ENOENT: no such file or directory",
        isError: true,
        ts: 2,
      },
      {
        type: "tool-use",
        id: "custom-shell",
        name: "custom_shell",
        input: { command: "ls" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "custom-shell",
        toolName: "custom_shell",
        content: "list output",
        isError: false,
        ts: 4,
      },
      {
        type: "tool-use",
        id: "custom-grep",
        name: "custom_grep",
        input: { pattern: "TODO" },
        ts: 5,
      },
      {
        type: "tool-result",
        toolUseId: "custom-grep",
        toolName: "custom_grep",
        content: "matched",
        isError: false,
        ts: 6,
      },
      {
        type: "tool-use",
        id: "read-call-skill",
        name: "read",
        input: { path: "/ws/.claude/skills/rh-gh-git/SKILL.md" },
        ts: 7,
      },
      {
        type: "tool-result",
        toolUseId: "read-call-skill",
        toolName: "read",
        filePath: "/ws/.claude/skills/rh-gh-git/SKILL.md",
        content: "skill",
        isError: false,
        readSize: { lines: 2, chars: 10, bytes: 10, label: "2 lines · 10 chars" },
        ts: 8,
      },
    ]);

    expect(context.markdownReads).toHaveLength(0);
    expect(context.contextLoads).toEqual([
      expect.objectContaining({ kind: "skill", name: "rh-gh-git", readCount: 1 }),
    ]);
    expect(context.wastedToolCalls).toEqual([
      expect.objectContaining({ name: "read", filePath: "/ws/tasks/T0001/trace.md" }),
    ]);
  });

  it("counts distinct completed calls, per-kind waste and expected exits, with compacted results", () => {
    const missing = "cat: x: No such file or directory";
    const result = (
      id: string,
      content: string,
      isError: boolean,
      name = "bash",
    ): PiRpcActivityEntry => ({
      type: "tool-result",
      toolUseId: id,
      toolName: name,
      content,
      isError,
      ts: 10,
    });
    const context = deriveAiSessionContext([
      result("ok", "fine", false),
      result("expected", "Command exited with code 1", true),
      result("aborted", "Command aborted", true),
      result("m1", missing, true),
      result("m1", missing, true),
      {
        type: "compact",
        id: "m2",
        toolUseId: "m2",
        originalType: "tool-result",
        title: "Result: bash",
        toolName: "bash",
        meta: missing,
        isError: true,
        ts: 11,
      },
      {
        type: "compact",
        id: "e2",
        toolUseId: "e2",
        originalType: "tool-result",
        title: "Result: bash",
        toolName: "bash",
        meta: "Command exited with code 1",
        isError: true,
        ts: 12,
      },
    ]);
    expect(context.toolCallCount).toBe(6);
    expect(context.expectedExitCount).toBe(2);
    expect(context.wasteKindCounts).toEqual({ "missing-path": 2 });
    expect(context.wastedToolCalls.map((call) => [call.id, call.kind])).toEqual([
      ["m2", "missing-path"],
      ["m1", "missing-path"],
    ]);
  });
});
