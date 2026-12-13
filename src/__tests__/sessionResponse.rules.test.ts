import { expect, it } from "vitest";
import { isTerminalPiRpcResponseFailure } from "../features/session-events/application/response";

it.each([
  ["failed prompt before a run", "prompt", false, false, true],
  ["prompt acceptance", "prompt", true, false, false],
  ["failed prompt during accepted work", "prompt", false, true, false],
  ["failed resume while running", "resume", false, true, false],
  ["failed catalog query at idle", "get_available_models", false, false, false],
] as const)("uses settlement authority for %s", (_name, command, success, runActive, terminal) => {
  expect(
    isTerminalPiRpcResponseFailure({ sessionId: "sid", command, success, data: null }, runActive),
  ).toBe(terminal);
});
