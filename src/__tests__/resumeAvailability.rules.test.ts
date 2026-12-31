import { describe, expect, it } from "vitest";
import { openResumeSessionPaths } from "../features/session-launch/domain/resumeAvailability";
import {
  mergePiSessionTabs,
  type PiSessionTabView,
} from "../features/session-launch/domain/shellModel";

describe("open Resume session identity", () => {
  it.each(["running", "idle", "connecting", "error", "disconnected"])(
    "reserves open %s tabs regardless of activation",
    (status) => {
      const tab: PiSessionTabView = {
        sessionId: "rpc",
        cockpitSessionId: 1,
        label: "Not a path",
        status,
      };
      expect([
        ...openResumeSessionPaths([tab, tab], {
          rpc: { activeSessionPath: "/exact/file.jsonl" },
          stale: { activeSessionPath: "/other.jsonl" },
        }),
      ]).toEqual(["/exact/file.jsonl"]);
      expect(
        openResumeSessionPaths([], { rpc: { activeSessionPath: "/exact/file.jsonl" } }).size,
      ).toBe(0);
    },
  );

  it("does not reserve a history whose only open tab has ended", () => {
    const tabs = [
      { sessionId: "old", resumeSessionPath: "/one.jsonl" },
      { sessionId: "new", resumeSessionPath: "/one.jsonl" },
    ];
    const ended = { activeSessionPath: "/one.jsonl", ended: true };
    expect(openResumeSessionPaths(tabs.slice(0, 1), { old: ended }).size).toBe(0);
    expect([...openResumeSessionPaths(tabs, { old: ended })]).toEqual(["/one.jsonl"]);
  });

  it("preserves a pending target through registration but prefers current history after a switch", () => {
    const tabs = mergePiSessionTabs(
      [{ sessionId: "rpc", cockpitSessionId: 1 }],
      [
        {
          sessionId: "rpc",
          cockpitSessionId: null,
          label: "Pending",
          resumeSessionPath: "/pending.jsonl",
        },
      ],
    );
    expect([...openResumeSessionPaths(tabs, {})]).toEqual(["/pending.jsonl"]);
    expect([
      ...openResumeSessionPaths(tabs, { rpc: { activeSessionPath: "/switched.jsonl" } }),
    ]).toEqual(["/switched.jsonl"]);
  });

  it("never infers identity from labels, basenames or unknown facts", () => {
    const tabs = [{ sessionId: "rpc", cockpitSessionId: 1, label: "/one/same.jsonl" }];
    expect(openResumeSessionPaths(tabs, {}).size).toBe(0);
    const paths = openResumeSessionPaths(tabs, { rpc: { activeSessionPath: "/two/same.jsonl" } });
    expect(paths.has("/one/same.jsonl")).toBe(false);
    expect(paths.has("/two/same.jsonl")).toBe(true);
  });
});
