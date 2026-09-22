import { describe, expect, it } from "vitest";
import {
  buildPiSessionTabViews,
  findLiveRegisteredPiTab,
  mergePiSessionTabs,
  piSessionStatusClass,
  planPiSessionClose,
  shouldAutoFocusRegisteredPiSession,
  type PiSessionTabInfo,
  type RegisteredPiSessionTab,
} from "../features/session-launch/domain/shellModel";

const registeredTabs: RegisteredPiSessionTab[] = [
  {
    sessionId: "kanban-task-workflow-1",
    cockpitSessionId: 11,
    label: "  T0626 refactor  ",
    context: { taskPath: "/workspace/epics/E0007/T0626" },
  },
  {
    sessionId: "guided-create-task-2",
    cockpitSessionId: 12,
    label: null,
    context: null,
  },
];

const localTabs: PiSessionTabInfo[] = [
  { sessionId: "kanban-task-workflow-1", cockpitSessionId: null, label: "Local rename" },
  { sessionId: "pi-session-manual", cockpitSessionId: null, label: "Pi manual" },
];

describe("piSessionShellModel", () => {
  it("projects mixed registered and local tabs without changing ordering or registration identity", () => {
    expect(mergePiSessionTabs(registeredTabs, localTabs)).toEqual([
      { sessionId: "kanban-task-workflow-1", cockpitSessionId: 11, label: "T0626 refactor" },
      { sessionId: "guided-create-task-2", cockpitSessionId: 12, label: "Pi 12" },
      { sessionId: "pi-session-manual", cockpitSessionId: null, label: "Pi manual" },
    ]);
  });

  it("derives registered labels and autofocus policy for manual, Kanban start/resume, and guided Create sessions", () => {
    expect(
      mergePiSessionTabs(
        [
          { sessionId: "kanban-task-1", cockpitSessionId: 3, label: " " },
          { sessionId: "plain", cockpitSessionId: 4 },
        ],
        [],
      ).map((tab) => tab.label),
    ).toEqual(["Kanban task", "Pi 4"]);

    expect(shouldAutoFocusRegisteredPiSession("guided-create-task-1")).toBe(true);
    expect(
      shouldAutoFocusRegisteredPiSession("kanban-task-workflow-1", { taskPath: "/task" }),
    ).toBe(true);
    expect(
      shouldAutoFocusRegisteredPiSession("kanban-task-workflow-resume-1", {
        taskPath: "/task",
      }),
    ).toBe(false);
    expect(shouldAutoFocusRegisteredPiSession("kanban-task-workflow-1", null)).toBe(false);
    expect(shouldAutoFocusRegisteredPiSession("pi-session-manual", { taskPath: "/task" })).toBe(
      false,
    );
  });

  it("derives live, active, status, and status-presentation facts", () => {
    expect(findLiveRegisteredPiTab(registeredTabs, 12)?.sessionId).toBe("guided-create-task-2");
    expect(findLiveRegisteredPiTab(registeredTabs, 99)).toBeNull();

    const displayed = mergePiSessionTabs(registeredTabs, localTabs);
    expect(
      buildPiSessionTabViews(displayed, "pi-session-manual", { "pi-session-manual": "running" }),
    ).toEqual([
      expect.objectContaining({
        sessionId: "kanban-task-workflow-1",
        status: "disconnected",
        isActive: false,
      }),
      expect.objectContaining({
        sessionId: "guided-create-task-2",
        status: "disconnected",
        isActive: false,
      }),
      expect.objectContaining({
        sessionId: "pi-session-manual",
        status: "running",
        isActive: true,
      }),
    ]);
    expect(piSessionStatusClass("running")).toBe("pi-session-tab-status-busy");
    expect(piSessionStatusClass("connecting")).toBe("pi-session-tab-status-busy");
    expect(piSessionStatusClass("idle")).toBe("pi-session-tab-status-idle");
    expect(piSessionStatusClass("connected")).toBe("pi-session-tab-status-idle");
    expect(piSessionStatusClass("disconnected")).toBe("pi-session-tab-status-unknown");
  });

  it("plans active and inactive close selection without mutating inputs", () => {
    const displayed = mergePiSessionTabs(registeredTabs, localTabs);
    expect(
      planPiSessionClose("pi-session-manual", localTabs, displayed, "pi-session-manual"),
    ).toEqual({
      closingTab: displayed[2],
      remainingLocalTabs: [localTabs[0]],
      wasActive: true,
      nextActiveTab: displayed[1],
    });
    expect(
      planPiSessionClose("kanban-task-workflow-1", localTabs, displayed, "pi-session-manual"),
    ).toEqual({
      closingTab: displayed[0],
      remainingLocalTabs: [localTabs[1]],
      wasActive: false,
      nextActiveTab: null,
    });
    expect(localTabs).toHaveLength(2);
    expect(displayed).toHaveLength(3);
  });
});
