import { afterEach, expect, it, vi } from "vitest";
import promptExtension from "../piExtensions/pivanToolPromptWording";

afterEach(() => vi.unstubAllEnvs());

it("keeps independent startup sections request-only, stable and isolated across conversations", () => {
  vi.stubEnv("PIVAN_STARTUP_CLI_ORIENTATION", "fixture catalog");
  vi.stubEnv("PIVAN_STARTUP_TASK_GUIDANCE", "first generation guides");
  const on = vi.fn();
  promptExtension({ on });
  expect(process.env.PIVAN_STARTUP_CLI_ORIENTATION).toBeUndefined();
  expect(process.env.PIVAN_STARTUP_TASK_GUIDANCE).toBeUndefined();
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
        sections: {
          original: "guidance",
          pivan_cli_orientation: "fixture catalog",
          pivan_task_guidance: "first generation guides",
        },
      },
      messages[1],
    ]);
    expect(messages[0].sections).toEqual({ original: "guidance" });
  }
  handler("session_shutdown")();
  expect(request()).toBeUndefined();
  handler("session_start")({ reason: "resume" });
  expect(request()).toBeUndefined();
  handler("session_start")({ reason: "startup" });
  expect(request()).toBeUndefined();
  const replacement = vi.fn();
  promptExtension({ on: replacement });
  expect(replacement).not.toHaveBeenCalledWith("context_with_system", expect.anything());

  vi.stubEnv("PIVAN_STARTUP_TASK_GUIDANCE", "next generation guides");
  promptExtension({ on: replacement });
  const nextHandler = (name: string) =>
    replacement.mock.calls.find(([event]) => event === name)![1];
  nextHandler("session_start")({ reason: "startup" });
  expect(nextHandler("context_with_system")({ messages }).messages[0].sections).toEqual({
    original: "guidance",
    pivan_task_guidance: "next generation guides",
  });
});

it("does not require or fabricate shared guidance when only CLI orientation is available", () => {
  vi.stubEnv("PIVAN_STARTUP_CLI_ORIENTATION", "fixture catalog");
  const on = vi.fn();
  promptExtension({ on });
  const handler = (name: string) => on.mock.calls.find(([event]) => event === name)![1];
  handler("session_start")({ reason: "startup" });
  const messages = [{ role: "system", sections: { original: "guidance" } }];
  expect(handler("context_with_system")({ messages }).messages[0].sections).toEqual({
    original: "guidance",
    pivan_cli_orientation: "fixture catalog",
  });
});
