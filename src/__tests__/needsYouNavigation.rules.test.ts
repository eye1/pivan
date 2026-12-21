import { describe, expect, it } from "vitest";
import { needsYouDestination } from "../app/needsYouDestination";
import { makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";

const target = { workspace: "/ws", task: "epics/E0001-smoke/T0001-sample", sessionId: "origin" };
const task = makeTaskSummary({ id: "T0001", path: `/ws/${target.task}` });
const workspace = { ...makePivanWorkspaceWithTasks([task]), root: "/ws" };

describe("needs-you click destination", () => {
  it("prefers the exact live session over its task", () => {
    expect(needsYouDestination(target, workspace, true)).toEqual({ kind: "session", id: "origin" });
  });

  it("selects the task after the session closes", () => {
    expect(needsYouDestination(target, workspace, false)).toEqual({ kind: "task", task });
  });

  it("leaves selection alone for a missing task or another workspace", () => {
    expect(
      needsYouDestination({ ...target, task: "epics/E0001-smoke/T0002-gone" }, workspace, false),
    ).toBeNull();
    expect(needsYouDestination({ ...target, task: null }, workspace, false)).toBeNull();
    expect(needsYouDestination({ ...target, workspace: "/other" }, workspace, true)).toBeNull();
  });
});
