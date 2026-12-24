import type { DemoEventStep } from "../../../src/demo/mockFormat";

export function liveSessionScript(): DemoEventStep[] {
  const sessionId = "demo-session-maps";
  const say = (delta: string, delayMs: number): DemoEventStep => ({
    channel: "pi-rpc:text",
    payload: { sessionId, delta },
    delayMs,
  });
  return [
    { channel: "pi-rpc:agent-start", payload: { sessionId } },
    {
      channel: "pi-rpc:tool-use",
      payload: {
        sessionId,
        id: "tu-live-1",
        name: "bash",
        input: { command: "npm test -- map/badge" },
      },
      delayMs: 300,
    },
    {
      channel: "pi-rpc:tool-result",
      payload: {
        sessionId,
        toolUseId: "tu-live-1",
        content: "Test Files  1 passed (1)\n     Tests  6 passed (6)",
        isError: false,
        durationMs: 2_100,
      },
      delayMs: 900,
    },
    say("The offline badge now shows ", 300),
    say("“Downloaded 2 days ago” ", 250),
    say("in the map corner. Starting the airplane-mode smoke next.", 250),
  ];
}
