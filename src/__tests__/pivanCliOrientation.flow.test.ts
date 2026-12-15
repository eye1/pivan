import { afterEach, expect, it, vi } from "vitest";
import promptExtension from "../piExtensions/pivanToolPromptWording";

afterEach(() => vi.unstubAllEnvs());

it("uses the startup reference in requests without mutating saved messages or carrying it across a switch", () => {
  vi.stubEnv("PIVAN_STARTUP_CLI_ORIENTATION", "fixture catalog");
  const on = vi.fn();
  promptExtension({ on });
  expect(process.env.PIVAN_STARTUP_CLI_ORIENTATION).toBeUndefined();
  const handler = (name: string) => on.mock.calls.find(([event]) => event === name)![1];
  const messages = [
    { role: "system", sections: { original: "guidance" }, toolsAdded: [{ name: "bash" }] },
    { role: "user", content: "hello" },
  ];
  const request = () => handler("context_with_system")({ messages });
  handler("session_start")({ reason: "startup" });
  for (let turn = 0; turn < 2; turn++) {
    expect(request().messages).toEqual([
      {
        ...messages[0],
        sections: { original: "guidance", pivan_cli_orientation: "fixture catalog" },
      },
      messages[1],
    ]);
    expect(messages[0].sections).toEqual({ original: "guidance" });
  }
  handler("session_shutdown")();
  expect(request()).toBeUndefined();
  handler("session_start")({ reason: "resume" });
  expect(request()).toBeUndefined();
  const replacement = vi.fn();
  promptExtension({ on: replacement });
  expect(replacement).not.toHaveBeenCalledWith("context_with_system", expect.anything());
});
