import { describe, expect, it } from "vitest";
import {
  isCanonicalTaskDirectory,
  isCanonicalTaskId,
  isTaskDirectoryCandidate,
} from "../lib/taskIdentity";
import { inferTaskForResumedPiSession } from "../features/session-launch/model/piSessionTaskInference";
import { makePivanTask, makePivanWorkspaceWithTasks } from "./factories/index";
import fixture from "../../tools/pivan-harness/tests/fixtures/task-id-contract-v1.json";
import { buildTaskPiRpcShellContext } from "../lib/piRpcShellContext";

describe("strict task identity and retained session evidence", () => {
  it.each(fixture.valid)("accepts %s", (id) => {
    expect(isCanonicalTaskId(id)).toBe(true);
    expect(isCanonicalTaskDirectory(`${id}-example-task`)).toBe(true);
    expect(isTaskDirectoryCandidate(`${id}-example-task`)).toBe(true);
  });

  it.each(fixture.invalid)("rejects %s as canonical", (id) => {
    expect(isCanonicalTaskId(id)).toBe(false);
    expect(isCanonicalTaskDirectory(`${id}-example-task`)).toBe(false);
    expect(() =>
      buildTaskPiRpcShellContext({ path: `/workspace/epics/E0001-example/${id}-example-task` }),
    ).toThrow("migration required");
  });

  it("routes invalid/legacy directory candidates to native migration diagnostics", () => {
    expect(isTaskDirectoryCandidate("T001-example")).toBe(true);
    expect(isTaskDirectoryCandidate("T10000-example")).toBe(true);
    expect(isTaskDirectoryCandidate("t0001-example")).toBe(true);
    expect(isTaskDirectoryCandidate("TNNNN-example")).toBe(true);
    expect(isTaskDirectoryCandidate("tmp")).toBe(false);
    expect(isTaskDirectoryCandidate("content")).toBe(false);
  });

  it("resumes legacy session labels/paths only through explicit migration associations", () => {
    const task = makePivanTask({ id: "T0888", slug: "migration" });
    const workspace = makePivanWorkspaceWithTasks([task]);
    const oldPath = "epics/E0007-repohub-gui/T888-migration";
    const newPath = "epics/E0007-repohub-gui/T0888-migration";
    const session = { label: "T888-migration", path: "/immutable/T888-session.jsonl" };
    expect(inferTaskForResumedPiSession({ workspace, session })).toBeNull();
    const migrated = { ...workspace, historicalTaskPaths: { [oldPath]: newPath } };
    expect(inferTaskForResumedPiSession({ workspace: migrated, session })?.taskPath).toBe(
      task.path,
    );
    expect(
      inferTaskForResumedPiSession({
        workspace: migrated,
        session: { label: "Retained original name" },
        entries: [
          {
            type: "initial-prompt",
            ts: 1,
            text: "Original immutable prompt",
            source: "kanban-dispatcher",
            taskPath: `${workspace.root}/${oldPath}`,
          },
        ],
      })?.taskPath,
    ).toBe(task.path);
    expect(session.label).toBe("T888-migration");
  });
});
