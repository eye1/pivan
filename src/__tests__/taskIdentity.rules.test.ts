import { describe, expect, it } from "vitest";
import {
  isCanonicalTaskDirectory,
  isCanonicalTaskId,
  isTaskDirectoryCandidate,
} from "../lib/taskIdentity";
import fixture from "../../tools/pivan-harness/tests/fixtures/task-id-contract-v1.json";
import { buildTaskPiRpcShellContext } from "../lib/piRpcShellContext";

describe("strict task identity", () => {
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
    ).toThrow("T0001–T9999");
  });

  it("routes invalid directory candidates to native diagnostics", () => {
    expect(isTaskDirectoryCandidate("T001-example")).toBe(true);
    expect(isTaskDirectoryCandidate("T10000-example")).toBe(true);
    expect(isTaskDirectoryCandidate("t0001-example")).toBe(true);
    expect(isTaskDirectoryCandidate("TNNNN-example")).toBe(true);
    expect(isTaskDirectoryCandidate("tmp")).toBe(false);
    expect(isTaskDirectoryCandidate("content")).toBe(false);
  });
});
