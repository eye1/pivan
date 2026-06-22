import { describe, expect, it } from "vitest";
import { inferTaskForResumedPiSession } from "../lib/piSessionTaskInference";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { makeTaskSummary, makeWorkspaceSummary } from "./factories";

const task356 = makeTaskSummary({
  id: "T356",
  slug: "pi-resume-task-cockpit-selection",
  path: "/ws/epics/E0007-repohub-gui/T356-pi-resume-task-cockpit-selection",
});
const task170 = makeTaskSummary({
  id: "T170",
  slug: "kanban-pi-session-traceability-resume",
  path: "/ws/epics/E0007-repohub-gui/T170-kanban-pi-session-traceability-resume",
});

function workspace(tasks = [task356, task170]) {
  return makeWorkspaceSummary({
    root: "/ws",
    epics: [
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks,
      },
    ],
  });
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
          text: `Please continue from /ws/epics/E0007-repohub-gui/T356-pi-resume-task-cockpit-selection/v1/checklist.md`,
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
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: null,
          tasks: [task356],
        },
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
});
