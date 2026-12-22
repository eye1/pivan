import { describe, expect, it } from "vitest";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary, makeEpicSummary } from "./test-utils";
import {
  showKanbanStartApprovalOptionsSet,
  newSessionEpicChosen,
  kanbanDetailOpened,
} from "../store/slices/uiPrefsSlice";
import {
  selectShowKanbanStartApprovalOptions,
  selectNewSessionEpicId,
  selectKanbanDetailTaskPath,
} from "../store/selectors/uiPrefsSelectors";

describe("Kanban detail identity", () => {
  it("hides loading and foreign-root targets without deleting same-root intent", () => {
    const store = createTestStore();
    store.dispatch(kanbanDetailOpened({ workspaceRoot: "/ws", taskPath: "same-relative-path" }));
    expect(selectKanbanDetailTaskPath(store.getState(), null)).toBeNull();
    expect(
      selectKanbanDetailTaskPath(store.getState(), makeWorkspaceSummary({ root: "/other" })),
    ).toBeNull();
    expect(selectKanbanDetailTaskPath(store.getState(), makeWorkspaceSummary())).toBe(
      "same-relative-path",
    );
  });
});

describe("uiPrefsSelectors — New AI Session epic default", () => {
  it("requires matching root and current membership without mutating the saved default", () => {
    const store = createTestStore();
    store.dispatch(newSessionEpicChosen({ workspaceRoot: "/a", epicId: "E0001" }));
    const workspace = makeWorkspaceSummary({
      root: "/a",
      epics: [makeEpicSummary({ id: "E0001" })],
    });
    expect(selectNewSessionEpicId(store.getState(), workspace)).toBe("E0001");
    expect(selectNewSessionEpicId(store.getState(), null)).toBe("");
    expect(selectNewSessionEpicId(store.getState(), { ...workspace, root: "/b" })).toBe("");
    expect(selectNewSessionEpicId(store.getState(), { ...workspace, epics: [] })).toBe("");
    expect(store.getState().uiPrefs.newSessionEpic).toEqual({
      workspaceRoot: "/a",
      epicId: "E0001",
    });
  });
});

it("reads the Kanban Start approval visibility preference", () => {
  const store = createTestStore();
  expect(selectShowKanbanStartApprovalOptions(store.getState())).toBe(false);
  store.dispatch(showKanbanStartApprovalOptionsSet(true));
  expect(selectShowKanbanStartApprovalOptions(store.getState())).toBe(true);
});
