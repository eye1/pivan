import { describe, it, expect } from "vitest";
import {
  selectionSlice,
  epicSelected,
  taskOpened,
  taskBrowsed,
  selectionCleared,
} from "../store/slices/selectionSlice";
import type { SelectionState } from "../store/slices/selectionSlice";

const empty: SelectionState = { epicId: null, taskPath: null, browsedPath: null };

function reduce(
  state: SelectionState,
  ...actions: ReturnType<(typeof selectionSlice.actions)[keyof typeof selectionSlice.actions]>[]
): SelectionState {
  return actions.reduce((s, a) => selectionSlice.reducer(s, a) as SelectionState, state);
}

describe("selectionSlice", () => {
  it("epicSelected sets epic", () => {
    const s = reduce(empty, epicSelected("E0001"));
    expect(s.epicId).toBe("E0001");
  });

  it("epicSelected on same epic is idempotent — no toggle-off", () => {
    let s = reduce(empty, epicSelected("E0001"));
    s = reduce(s, epicSelected("E0001"));
    expect(s.epicId).toBe("E0001"); // stays selected, doesn't toggle off
  });

  it("epicSelected(null) deselects", () => {
    let s = reduce(empty, epicSelected("E0001"));
    s = reduce(s, epicSelected(null));
    expect(s.epicId).toBeNull();
  });

  it("taskOpened sets all three atomically", () => {
    const s = reduce(empty, taskOpened({ epicId: "E0001", taskPath: "/t/T001" }));
    expect(s.epicId).toBe("E0001");
    expect(s.taskPath).toBe("/t/T001");
    expect(s.browsedPath).toBe("/t/T001");
  });

  it("taskOpened with explicit browsedPath", () => {
    const s = reduce(
      empty,
      taskOpened({ epicId: "E0001", taskPath: "/t/T001", browsedPath: "/other" }),
    );
    expect(s.browsedPath).toBe("/other");
  });

  it("taskBrowsed sets browsed path", () => {
    const s = reduce(empty, taskBrowsed("/t/T001"));
    expect(s.browsedPath).toBe("/t/T001");
    expect(s.taskPath).toBeNull(); // only browsed changed
  });

  it("selectionCleared resets all", () => {
    let s = reduce(empty, taskOpened({ epicId: "E0001", taskPath: "/t/T001" }));
    s = reduce(s, selectionCleared());
    expect(s.epicId).toBeNull();
    expect(s.taskPath).toBeNull();
    expect(s.browsedPath).toBeNull();
  });

  it("taskOpened is atomic — one dispatch replaces multiple setters", () => {
    // Audit §2 observation 2: previously 3 setter calls for one user action
    const s = reduce(empty, taskOpened({ epicId: "E0007", taskPath: "/t/T053" }));
    expect(s.epicId).toBe("E0007");
    expect(s.taskPath).toBe("/t/T053");
    expect(s.browsedPath).toBe("/t/T053");
    // One action log entry instead of 3
  });
});
