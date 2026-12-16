import { expect, it, vi } from "vitest";
import { forkSessionHistory } from "../features/session-interaction/application/sessionFork";

const forkPath = "/saved/fork.jsonl";
const cases = [
  { name: "flushes before forking and publishes the active path", path: forkPath },
  { name: "does not fork when stale after the flush", staleAt: "flush" },
  { name: "does not publish a cancelled fork", result: null },
  { name: "does not publish a stale result", staleAt: "fork" },
  { name: "reports a current fork error once", fails: true, reports: true },
  { name: "does not report a stale fork error", staleAt: "fork", fails: true },
] satisfies Array<{
  name: string;
  path?: string;
  staleAt?: "flush" | "fork";
  result?: null;
  fails?: boolean;
  reports?: boolean;
}>;

it.each(cases)("$name", async ({ path, staleAt, result, fails, reports }) => {
  let current = true;
  const request = { rpcSessionId: "s1", entryId: "m1", isCurrent: () => current };
  const error = new Error("fork rejected");
  const ports = {
    flushSessionTiming: vi.fn(async () => {
      await Promise.resolve();
      if (staleAt === "flush") current = false;
    }),
    forkAndPublish: vi.fn(async () => {
      await Promise.resolve();
      if (staleAt === "fork") current = false;
      if (fails) throw error;
      return result === null ? null : forkPath;
    }),
    setActiveSessionPath: vi.fn(),
    reportError: vi.fn(),
  };

  const operation = forkSessionHistory(request, ports);
  expect(ports.flushSessionTiming).toHaveBeenCalledExactlyOnceWith("s1");
  expect(ports.forkAndPublish).not.toHaveBeenCalled();
  await operation;

  if (staleAt === "flush") expect(ports.forkAndPublish).not.toHaveBeenCalled();
  else expect(ports.forkAndPublish).toHaveBeenCalledExactlyOnceWith(request);
  if (path) expect(ports.setActiveSessionPath).toHaveBeenCalledExactlyOnceWith(path);
  else expect(ports.setActiveSessionPath).not.toHaveBeenCalled();
  if (reports) expect(ports.reportError).toHaveBeenCalledExactlyOnceWith(error);
  else expect(ports.reportError).not.toHaveBeenCalled();
});
