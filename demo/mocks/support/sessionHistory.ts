import type { PiSessionHistory } from "../../../src/shared/piActivity";

export function demoSessionHistory(
  session: { rpc: string; epicId: string; entries: PiSessionHistory["entries"] },
  sessionPath: string,
  workspaceRoot: string,
  model: { provider: string; id: string },
): PiSessionHistory {
  const first = session.entries[0];
  const last = session.entries.at(-1);
  return {
    sessionPath,
    entries: session.entries,
    savedEpicGrouping: { workspaceRoot, epicId: session.epicId },
    savedSettings: { model, thinkingLevel: "medium" },
    ...(session.rpc === "demo-session-maps" &&
      first &&
      last && {
        activityRange: {
          sessionId: session.rpc,
          stopMessageId: null,
          complete: true,
          startMs: first.ts,
          endMs: last.ts,
          activityCount: session.entries.length,
        },
      }),
  };
}
