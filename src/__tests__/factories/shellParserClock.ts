import { vi } from "vitest";
import * as shellParser from "../../piExtensions/toolBoundaryParser";

export async function withParserClock<T>(parse: () => Promise<T>, now = () => 0): Promise<T> {
  const clock = vi.spyOn(performance, "now").mockImplementation(now);
  try {
    return await parse();
  } finally {
    clock.mockRestore();
  }
}

export function pinShellParserClock() {
  const parse = shellParser.parseShell;
  const parser = vi
    .spyOn(shellParser, "parseShell")
    .mockImplementation((...args) => withParserClock(() => parse(...args)));
  return () => parser.mockRestore();
}
