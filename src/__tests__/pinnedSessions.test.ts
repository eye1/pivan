import { describe, expect, it } from "vitest";
import {
  PINNED_SESSIONS_LIMIT,
  parsePinnedSessions,
  pinnableSession,
  togglePinnedSession,
} from "../features/session-launch/domain/pinnedSessions";

const root = "/workspace";
const pin = {
  path: "/history/a.jsonl",
  label: "Assistant",
  kind: "epic",
  epicId: "E0005",
} as const;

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

  it("admits only epic assistants and plain sessions with a known file", () => {
    expect(pinnableSession("epic", pin.path, pin.label, pin.epicId)).toEqual(pin);
    expect(pinnableSession("other", pin.path, "Plain")).toEqual({
      path: pin.path,
      label: "Plain",
      kind: "ordinary",
    });
    expect(pinnableSession("other", null, "Plain")).toBeNull();
    expect(pinnableSession("task", pin.path, pin.label)).toBeNull();
    expect(pinnableSession("creator", pin.path, pin.label)).toBeNull();
  });
});
