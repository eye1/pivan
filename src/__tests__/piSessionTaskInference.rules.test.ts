import { describe, expect, it } from "vitest";
import { inferTaskForResumedPiSession } from "../features/session-launch/model/piSessionTaskInference";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import {
  makePivanEpicWithTasks,
  makePivanTask,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
  makeWorkspaceSummary,
} from "./factories/index";

const task356 = makePivanTask({
  id: "T0356",
  slug: "pi-resume-task-cockpit-selection",
});
const task170 = makePivanTask({
  id: "T0170",
  slug: "kanban-pi-session-traceability-resume",
});
const task375 = makePivanTask({
  id: "T0375",
  slug: "reduce-guided-task-plan-checklist-duplication",
});

function workspace(tasks = [task356, task170]) {
  return makePivanWorkspaceWithTasks(tasks);
}

describe("inferTaskForResumedPiSession", () => {
  it("prefers a validated explicit taskPath in resumed initial-prompt activity", () => {
    const entries: PiRpcActivityEntry[] = [
      {
        type: "initial-prompt",
        text: "Task prompt also mentions T0170-kanban-pi-session-traceability-resume as context.",
        ts: 1,
        source: "kanban-dispatcher",
        taskPath: task356.path,
      },
    ];

    expect(
      inferTaskForResumedPiSession({
        workspace: workspace(),
        session: { label: "older session" },
        entries,
      })?.taskPath,
    ).toBe(task356.path);
  });

  it("finds a reviewer's task from its transcript path, whatever other tasks it read", () => {
    const id =
      "kanban__review-1a2b3c4d__attempt-1__E0005-pivan__epic.md__T0356-pi-resume-task-cockpit-selection";
    const result = inferTaskForResumedPiSession({
      workspace: workspace(),
      session: { id, label: id, path: `/sessions/${id}.jsonl` },
      entries: [{ type: "text", delta: `Compared with ${task170.path}`, ts: 1 }],
    });

    expect(result).toMatchObject({ taskPath: task356.path, source: "session-metadata" });
  });

  it("matches task-labelled Pi session names without requiring a sidebar selection", () => {
    const result = inferTaskForResumedPiSession({
      workspace: workspace(),
      session: {
        label: "T0356 workflow-20260622-085738 pi-resume-task-cockpit-selection",
        path: "/Users/example/.pi/agent/sessions/ws/session.jsonl",
      },
      entries: [],
    });

    expect(result).toMatchObject({ taskPath: task356.path, source: "session-metadata" });
  });

  it("matches canonical task paths in loaded activity when session metadata has no task label", () => {
    const result = inferTaskForResumedPiSession({
      workspace: workspace(),
      session: { label: "continue previous work" },
      entries: [
        {
          type: "user-input",
          text: `Please continue from /ws/epics/E0007-repohub-gui/T0356-pi-resume-task-cockpit-selection/checklist.md`,
          ts: 1,
        },
      ],
    });

    expect(result?.taskPath).toBe(task356.path);
  });

  it.each(["epic", "duty"] as const)(
    "does not assign a resumed %s to the only task in its history",
    (displayType) => {
      const summary = workspace();
      const epicId = summary.epics[0].id;
      const input = {
        workspace: summary,
        session: { label: "Renamed history" },
        entries: [
          { type: "user-input" as const, text: `Review ${task356.path}/checklist.md`, ts: 1 },
        ],
      };
      expect(inferTaskForResumedPiSession(input)?.taskPath).toBe(task356.path);
      expect(inferTaskForResumedPiSession({ ...input, launchDisplayType: displayType })).toBeNull();
      expect(
        inferTaskForResumedPiSession({
          ...input,
          savedGrouping: { workspaceRoot: summary.root, epicId, displayType },
        }),
      ).toBeNull();
    },
  );

  it("uses valid saved types before falling back to the initial epic-assistant prompt", () => {
    const summary = workspace();
    const epicId = summary.epics[0].id;
    const inputs = {
      workspace: summary,
      session: { label: "Renamed history" },
      entries: [
        {
          type: "compact" as const,
          id: "prompt",
          originalType: "user-input" as const,
          title: "User",
          detail: `You are a long-lived Pivan epic assistant focused on ${epicId} — demo. Review ${task356.path}`,
          ts: 1,
        },
      ],
    };
    expect(inferTaskForResumedPiSession(inputs)).toBeNull();
    expect(
      inferTaskForResumedPiSession({
        ...inputs,
        savedGrouping: { workspaceRoot: summary.root, epicId, displayType: "other" },
      })?.taskPath,
    ).toBe(task356.path);
    expect(
      inferTaskForResumedPiSession({
        ...inputs,
        savedGrouping: { workspaceRoot: "/foreign", epicId, displayType: "other" },
      }),
    ).toBeNull();
  });

  it.each(["initial-prompt", "user-input"] as const)(
    "does not adopt Cockpit analysis provenance from persisted %s history",
    (type) => {
      const text = `You are a dedicated Pivan optimization-analysis session launched from the Cockpit wrench (General or Friction).\nSource task: ${task356.path}`;
      const entries: PiRpcActivityEntry[] = [
        type === "initial-prompt" ? { type, text, source: "manual", ts: 1 } : { type, text, ts: 1 },
        { type: "tool-result", toolUseId: "read", content: task356.path, isError: false, ts: 2 },
      ];
      expect(
        inferTaskForResumedPiSession({
          workspace: workspace(),
          session: { label: "renamed analysis" },
          entries,
        }),
      ).toBeNull();
      expect(
        inferTaskForResumedPiSession({
          workspace: workspace(),
          session: { label: "analysis" },
          entries: [
            {
              type: "initial-prompt",
              text,
              source: "kanban-dispatcher",
              taskPath: task356.path,
              ts: 1,
            },
          ],
        })?.taskPath,
      ).toBe(task356.path);
    },
  );

  it.each([
    ["widget-analysis session launched from an Indicators widget wrench.", false],
    ["widget-analysis session launched from an Indicators widget wrench.", true],
    ["storage cleanup session launched from the Storage widget wrench.", false],
    ["storage cleanup session launched from the Storage widget wrench.", true],
  ] as const)("excludes the %s from heuristic adoption on Resume (compact=%s)", (role, compact) => {
    const text = `You are a dedicated Pivan ${role}\nReport: ${task356.path}`;
    const entries: PiRpcActivityEntry[] = [
      compact
        ? {
            type: "compact",
            id: "prompt",
            originalType: "user-input",
            title: "User",
            detail: text,
            ts: 1,
          }
        : { type: "user-input", text, ts: 1 },
      {
        type: "tool-use",
        id: "artifact",
        name: "read",
        input: { path: `${task356.path}/checklist.md` },
        ts: 2,
      },
    ];
    expect(
      inferTaskForResumedPiSession({
        workspace: workspace(),
        session: { label: "T0356 renamed" },
        entries,
      }),
    ).toBeNull();
    expect(
      inferTaskForResumedPiSession({
        workspace: workspace(),
        session: {},
        entries: [
          ...entries,
          {
            type: "initial-prompt",
            text: "explicit",
            taskPath: task356.path,
            source: "manual",
            ts: 3,
          },
        ],
      })?.taskPath,
    ).toBe(task356.path);
  });

  it("does not classify quoted analysis text in later activity as the initial role", () => {
    expect(
      inferTaskForResumedPiSession({
        workspace: workspace(),
        session: {},
        entries: [
          { type: "user-input", text: `Continue ${task356.path}`, ts: 1 },
          {
            type: "text",
            delta:
              "You are a dedicated Pivan optimization-analysis session launched from the Cockpit wrench (General or Friction).",
            ts: 2,
          },
        ],
      })?.taskPath,
    ).toBe(task356.path);
  });

  it("rejects ambiguous bare task IDs instead of guessing", () => {
    const otherT356 = makeTaskSummary({
      id: "T0356",
      slug: "same-number-other-epic",
      path: "/ws/epics/E0008-other/T0356-same-number-other-epic",
    });
    const summary = makeWorkspaceSummary({
      root: "/ws",
      epics: [
        makePivanEpicWithTasks([task356], { statusText: null }),
        {
          id: "E0008",
          slug: "other",
          path: "/ws/epics/E0008-other",
          statusText: null,
          tasks: [otherT356],
        },
      ],
    });

    expect(
      inferTaskForResumedPiSession({
        workspace: summary,
        session: { label: "T0356 old run" },
        entries: [],
      }),
    ).toBeNull();
  });

  it("returns no match when no recognized task reference exists", () => {
    expect(
      inferTaskForResumedPiSession({
        workspace: workspace(),
        session: { label: "scratch exploration" },
        entries: [{ type: "user-input", text: "hello", ts: 1 }],
      }),
    ).toBeNull();
  });

  it("does not infer an existing task from resumed guided Create task references", () => {
    expect(
      inferTaskForResumedPiSession({
        workspace: workspace([task356, task170, task375]),
        session: {
          id: "guided-create-task-20260622-140000Z",
          label: "Create task · bug fix · E0007 guided-create-task-20260622-140000Z",
          path: "/Users/example/.pi/agent/sessions/ws/guided-create-task.jsonl",
        },
        entries: [
          {
            type: "initial-prompt",
            text: "Duplicate scan found T0375-reduce-guided-task-plan-checklist-duplication as context only.",
            ts: 1,
            source: "manual",
          },
          {
            type: "tool-result",
            toolUseId: "read-1",
            content:
              "/ws/epics/E0007-repohub-gui/T0375-reduce-guided-task-plan-checklist-duplication/checklist.md",
            isError: false,
            ts: 2,
          },
        ],
      }),
    ).toBeNull();
  });

  it("restores a guided Create association from validated persisted stub evidence", () => {
    const command =
      'pivan-harness create-task-stub epics/E0007-repohub-gui reduce-guided-task-plan-checklist-duplication --title "Reduce duplication" --json';
    const result = inferTaskForResumedPiSession({
      workspace: workspace([task356, task170, task375]),
      session: {
        id: "guided-create-task-20260622-140000Z",
        label: "Create task · bug fix · E0007",
      },
      entries: [
        { type: "tool-use", id: "stub-1", name: "bash", input: { command }, ts: 1 },
        {
          type: "tool-result",
          toolUseId: "stub-1",
          content: [
            "warning: leaving unrelated untracked paths uncommitted while publishing task stub:",
            "?? epics/E0007-repohub-gui/T0554-unrelated/tmp/",
            JSON.stringify({
              task_id: task375.id,
              task_dir: task375.path,
              version: null,
              version_dir: `${task375.path}/v1`,
              commit: "a".repeat(40),
              push_status: "pushed",
            }),
          ].join("\n"),
          isError: false,
          ts: 2,
        },
      ],
    });

    expect(result).toMatchObject({
      taskPath: task375.path,
      source: "guided-task-creation",
    });
  });

  it("still honors an explicit taskPath in guided Create resumed activity", () => {
    const result = inferTaskForResumedPiSession({
      workspace: workspace([task356, task170, task375]),
      session: {
        id: "guided-create-task-20260622-140000Z",
        label: "Create task · bug fix · E0007 guided-create-task-20260622-140000Z",
      },
      entries: [
        {
          type: "initial-prompt",
          text: "Prompt body mentions T0375-reduce-guided-task-plan-checklist-duplication as background.",
          ts: 1,
          source: "manual",
          taskPath: task356.path,
        },
      ],
    });

    expect(result).toMatchObject({ taskPath: task356.path, source: "explicit-task-path" });
  });
});
