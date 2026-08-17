import { describe, expect, it } from "vitest";
import { inferTaskForResumedPiSession } from "../lib/piSessionTaskInference";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import {
  makePivanEpicWithTasks,
  makePivanTask,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
  makeWorkspaceSummary,
} from "./factories";

const task356 = makePivanTask({
  id: "T356",
  slug: "pi-resume-task-cockpit-selection",
});
const task170 = makePivanTask({
  id: "T170",
  slug: "kanban-pi-session-traceability-resume",
});
const task375 = makePivanTask({
  id: "T375",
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
        text: "Task prompt also mentions T170-kanban-pi-session-traceability-resume as context.",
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

  it("matches task-labelled Pi session names without requiring a sidebar selection", () => {
    const result = inferTaskForResumedPiSession({
      workspace: workspace(),
      session: {
        label: "T356 workflow-20260622-085738 pi-resume-task-cockpit-selection",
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
          text: `Please continue from /ws/epics/E0007-repohub-gui/T356-pi-resume-task-cockpit-selection/checklist.md`,
          ts: 1,
        },
      ],
    });

    expect(result?.taskPath).toBe(task356.path);
  });

  it("rejects ambiguous bare task IDs instead of guessing", () => {
    const otherT356 = makeTaskSummary({
      id: "T356",
      slug: "same-number-other-epic",
      path: "/ws/epics/E0008-other/T356-same-number-other-epic",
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
        session: { label: "T356 old run" },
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
            text: "Duplicate scan found T375-reduce-guided-task-plan-checklist-duplication as context only.",
            ts: 1,
            source: "manual",
          },
          {
            type: "tool-result",
            toolUseId: "read-1",
            content:
              "/ws/epics/E0007-repohub-gui/T375-reduce-guided-task-plan-checklist-duplication/checklist.md",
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
            "?? epics/E0007-repohub-gui/T554-unrelated/tmp/",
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

  it("restores an Epic assistant planner association from validated persisted stub evidence", () => {
    const command =
      'pivan-harness create-task-stub epics/E0007-repohub-gui reduce-guided-task-plan-checklist-duplication --title "Reduce duplication" --json';
    const result = inferTaskForResumedPiSession({
      workspace: workspace([task356, task170, task375]),
      session: {
        id: "pi-session-planner-1",
        label: "Epic assistant · E0007 · repohub-gui",
      },
      entries: [
        { type: "tool-use", id: "stub-1", name: "bash", input: { command }, ts: 1 },
        {
          type: "tool-result",
          toolUseId: "stub-1",
          content: JSON.stringify({
            task_id: task375.id,
            task_dir: task375.path,
            version: null,
            version_dir: `${task375.path}/v1`,
            commit: "a".repeat(40),
            push_status: "pushed",
          }),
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
          text: "Prompt body mentions T375-reduce-guided-task-plan-checklist-duplication as background.",
          ts: 1,
          source: "manual",
          taskPath: task356.path,
        },
      ],
    });

    expect(result).toMatchObject({ taskPath: task356.path, source: "explicit-task-path" });
  });
});
