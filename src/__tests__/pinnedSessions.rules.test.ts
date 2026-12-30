import { describe, expect, it } from "vitest";
import {
  PINNED_SESSIONS_LIMIT,
  parsePinnedSessions,
  pinnedResumePresentation,
  projectOpenSessionPins,
  projectPinnedSessionGroups,
  refreshOpenSessionPins,
  togglePinnedSession,
} from "../features/session-launch/domain/pinnedSessions";
import type { PiSessionTabView } from "../features/session-launch/domain/shellModel";

const root = "/workspace";
const pin = {
  path: "/history/a.jsonl",
  label: "Assistant",
  kind: "epic",
  epicId: "E0005",
} as const;

const openTab: PiSessionTabView = {
  sessionId: "open",
  cockpitSessionId: 7,
  label: "Renamed",
  status: "idle",
  displayRole: "epic",
  groupId: "E0007",
  resumeSessionPath: pin.path,
};

function parse(entries: unknown[], version = 1, workspaceRoot = root) {
  return parsePinnedSessions(JSON.stringify({ version, workspaceRoot, entries }), root);
}

describe("pinned AI sessions", () => {
  it("fails closed on unreadable, newer and foreign workspace records", () => {
    expect(parsePinnedSessions(null, root)).toEqual({ state: "ready", entries: [] });
    expect(parsePinnedSessions("{", root)).toEqual({ state: "unsupported" });
    expect(parse([pin], 2)).toEqual({ state: "unsupported" });
    expect(parse([pin], 1, "/other")).toEqual({ state: "unsupported" });
  });

  it("keeps the first eligible entry per path in pin order", () => {
    const second = { kind: "ordinary", path: "/history/b.jsonl", label: "Plain" };
    expect(
      parse([
        null,
        { ...pin, kind: "creator" },
        pin,
        { ...pin, label: "Duplicate" },
        { ...second, epicId: 123, content: "Not part of the record" },
        { ...pin, path: " " },
      ]),
    ).toEqual({ state: "ready", entries: [pin, second] });
  });

  it("groups interleaved pins by epic number with Other last, without changing pin order in storage", () => {
    const entries = Object.freeze(
      [undefined, "E0009", "E0005", "E0005", "E0007", "E0005", undefined, "E0005"].map(
        (epicId, index) => ({ ...pin, path: `/history/${index}.jsonl`, epicId }),
      ),
    );
    expect(
      projectPinnedSessionGroups(entries, [], {}).map(({ epicId, rows }) => ({
        epicId,
        pins: rows.map((row) => row.pin),
      })),
    ).toEqual([
      { epicId: "E0005", pins: [entries[2], entries[3], entries[5], entries[7]] },
      { epicId: "E0007", pins: [entries[4]] },
      { epicId: "E0009", pins: [entries[1]] },
      { epicId: undefined, pins: [entries[0], entries[6]] },
    ]);
  });

  it("refreshes a missing or stale epic from the open tab without changing the saved kind", () => {
    const renamed = { ...openTab, displayRole: "other" } as const;
    for (const saved of [pin, { ...pin, epicId: undefined }]) {
      expect(refreshOpenSessionPins([saved], [renamed], {})).toEqual([
        { ...pin, label: "Renamed", epicId: "E0007" },
      ]);
    }
  });

  it.each([null, "invalid"])("keeps the saved epic when the open epic is %s", (groupId) => {
    expect(refreshOpenSessionPins([pin], [{ ...openTab, groupId }], {})).toEqual([
      { ...pin, label: "Renamed" },
    ]);
  });

  it("keeps the same pin when nothing changes or the session is closed", () => {
    const entries = [pin];
    for (const groupId of [pin.epicId, null]) {
      expect(refreshOpenSessionPins(entries, [{ ...openTab, groupId, label: pin.label }], {})).toBe(
        entries,
      );
    }
    expect(refreshOpenSessionPins(entries, [], {})).toBe(entries);
  });

  it("bounds the record and refuses to evict a pin when it is full", () => {
    const entries = Array.from({ length: PINNED_SESSIONS_LIMIT + 1 }, (_, index) => ({
      ...pin,
      path: `/history/${index}.jsonl`,
    }));
    const visible = entries.slice(0, PINNED_SESSIONS_LIMIT);
    expect(parse(entries)).toEqual({ state: "ready", entries: visible });
    expect(togglePinnedSession(visible, pin)).toBeNull();
    expect(togglePinnedSession(visible, visible[0])).toEqual(visible.slice(1));
    expect(togglePinnedSession(visible.slice(1), pin)).toEqual([...visible.slice(1), pin]);
  });

  it("projects pin controls only for eligible Open rows in the selected workspace", () => {
    const tabs: PiSessionTabView[] = [
      openTab,
      { ...openTab, sessionId: "duty", displayRole: "duty" },
      { ...openTab, sessionId: "plain", displayRole: "other" },
      { ...openTab, sessionId: "task", displayRole: "task" },
      { ...openTab, sessionId: "creator", displayRole: "creator" },
      { ...openTab, sessionId: "no-file", resumeSessionPath: undefined },
    ];
    const ready = { state: "ready", entries: [pin] } as const;
    const rows = projectOpenSessionPins(tabs, { plain: "/history/live.jsonl" }, root, ready);
    expect(rows.map(({ pin }) => pin?.path ?? null)).toEqual([
      pin.path,
      pin.path,
      "/history/live.jsonl",
      null,
      null,
      null,
    ]);
    expect(rows[1].pin?.kind).toBe("epic");
    expect(rows.map(({ isPinned }) => isPinned)).toEqual([true, true, false, true, true, false]);
    expect(projectOpenSessionPins([openTab], {}, null, ready)[0].pin).toBeNull();
    expect(projectOpenSessionPins([openTab], {}, root, { state: "unsupported" })[0].pin).toBeNull();
  });

  it("matches a pin to an open exact file and preserves its last refreshed epic and label on close", () => {
    expect(projectPinnedSessionGroups([pin], [openTab], {})).toEqual([
      { epicId: "E0005", rows: [{ pin, openTab }] },
    ]);
    expect(
      projectPinnedSessionGroups([pin], [openTab], { open: "/history/different.jsonl" })[0].rows[0]
        .openTab,
    ).toBeUndefined();
    const updated = refreshOpenSessionPins([pin], [openTab], {});
    expect(updated).toEqual([{ ...pin, label: "Renamed", epicId: "E0007" }]);
    expect(refreshOpenSessionPins(updated, [], {})).toBe(updated);
  });

  it.each([
    [undefined, false, "checking", null, "Checking…", true],
    [undefined, false, "missing", null, "Session file unavailable", true],
    [undefined, false, "error", null, "Session lookup failed", false],
    [undefined, false, "ready", "closed", null, false],
    [undefined, true, "ready", null, "Resuming…", true],
    ["idle", true, "missing", "open", null, false],
    ["error", false, "checking", "open", "Session error", false],
  ] as const)(
    "presents pin state (open=%s, pending=%s, lookup=%s)",
    (open, pending, lookup, state, status, disabled) => {
      expect(pinnedResumePresentation(open, pending, lookup)).toEqual({
        state,
        status,
        disabled,
      });
    },
  );

  it("captures the label, display kind and known epic for eligible Open rows", () => {
    const actual = projectOpenSessionPins(
      [
        { ...openTab, label: pin.label, groupId: pin.epicId },
        { ...openTab, label: "Plain", displayRole: "other", groupId: null },
      ],
      {},
      root,
      { state: "ready", entries: [] },
    );
    expect(actual.map((row) => row.pin)).toEqual([
      pin,
      { path: pin.path, label: "Plain", kind: "ordinary" },
    ]);
  });
});
