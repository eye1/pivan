import { expect, it } from "vitest";
import { briefAccessesInDirectory, chooseEpicBrief } from "../features/cockpit/domain/epicBrief";
import { epicFolderForSession } from "../features/cockpit/domain/epicTrace";
import {
  deriveCockpitTabAvailability,
  visibleCockpitTabs,
} from "../features/cockpit/domain/taskCockpitShell";
import {
  activityLoaded,
  piRpcSlice,
  sessionConnecting,
  toolUseEnded,
} from "../features/session-interaction/state/piRpcSlice";

const sessionId = "brief-session";
const epic = { id: "E0001", path: "/ws/epics/E0001-alpha" };
const directory = `${epic.path}/briefs`;
const first = `${directory}/first.md`;
const second = `${directory}/second.md`;

it("selects the most recent write ahead of later reads, while honoring an existing pick", () => {
  const read = { path: first, written: false };
  const edit = { path: second, written: true };
  const editedLater = { path: first, written: true };
  expect(chooseEpicBrief([read], undefined)).toBe(first);
  expect(chooseEpicBrief([edit, read], undefined)).toBe(second);
  expect(chooseEpicBrief([edit, editedLater], undefined)).toBe(first);
  expect(chooseEpicBrief([edit, read], first)).toBe(first);
  expect(chooseEpicBrief([edit], first)).toBe(second);
});

it("merges live successes into restored facts without retaining failed, shell, or superseded accesses", () => {
  const reduce = piRpcSlice.reducer;
  let state = reduce(undefined, sessionConnecting(sessionId));
  state = reduce(
    state,
    activityLoaded({ sessionId, entries: [], briefAccesses: [{ path: first, written: true }] }),
  );
  const result = (toolName: string, filePath: string, isError = false) => {
    state = reduce(
      state,
      toolUseEnded({
        sessionId,
        toolUseId: `${toolName}:${filePath}`,
        toolName,
        filePath,
        isError,
        content: "fixture outcome",
      }),
    );
  };
  result("read", second);
  result("edit", `${directory}/failed.md`, true);
  result("bash", `${directory}/mentioned.md`);
  result("read", "/ws/epics/E0002-foreign/briefs/other.md");
  result("read", `${directory}/nested/ignore.md`);
  result("read", first);
  const accesses = briefAccessesInDirectory(
    state.sessions[sessionId].briefAccesses ?? [],
    directory,
  );
  expect(accesses).toEqual([
    { path: first, written: true },
    { path: second, written: false },
  ]);
  result("write", second);
  expect(
    chooseEpicBrief(
      briefAccessesInDirectory(state.sessions[sessionId].briefAccesses ?? [], directory),
      undefined,
    ),
  ).toBe(second);
  state = reduce(state, activityLoaded({ sessionId, entries: [], briefAccesses: [] }));
  expect(state.sessions[sessionId].briefAccesses).toEqual([]);
});

it.each([
  ["epic", null, true, true],
  ["epic", null, false, false],
  ["epic", "/ws/task", true, false],
  ["task", "/ws/task", true, false],
  ["creator", null, true, false],
  ["reviewer", null, true, false],
  ["other", null, true, false],
] as const)(
  "shows the Brief rail for role %s / task %s / eligible file %s: %s",
  (displayRole, taskPath, hasFile, expected) => {
    const folder = epicFolderForSession({
      taskPath,
      liveCockpitSessionId: 1,
      tabs: [{ cockpitSessionId: 1, displayRole, groupId: epic.id }],
      epics: [epic],
    });
    const availability = deriveCockpitTabAvailability({
      activePanel: "session",
      hasReadableTechSpec: false,
      friction: "empty",
      smoke: "empty",
      hasTaskFeatureBranch: false,
      hasEpicBrief: !!folder && hasFile,
    });
    const ids = visibleCockpitTabs(availability, Boolean(taskPath)).map((tab) => tab.id);
    expect(ids.includes("brief")).toBe(expected);
    if (expected) expect(ids.slice(0, 3)).toEqual(["session", "general", "brief"]);
  },
);
