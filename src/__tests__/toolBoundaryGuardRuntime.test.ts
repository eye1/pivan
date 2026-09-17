// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import guard from "../piExtensions/pivanToolBoundaryGuard";

type Handler = Parameters<Parameters<typeof guard>[0]["on"]>[1];
const directories: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function session() {
  let handler!: Handler;
  guard({
    on: (event, callback) => {
      expect(event).toBe("tool_call");
      handler = callback;
    },
  });
  const notify = vi.fn();
  return {
    notify,
    // Inert event only: never execute the filesystem tool.
    evaluate: () =>
      handler(
        { toolName: "read", input: { path: "/Users" } },
        { cwd: "/workspace", ui: { notify } },
      ),
  };
}

function config() {
  const directory = mkdtempSync(join(tmpdir(), "pivan-guard-test-"));
  directories.push(directory);
  const path = join(directory, "config.json");
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", path);
  return (contents: string) => {
    writeFileSync(`${path}.next`, contents);
    renameSync(`${path}.next`, path);
  };
}

describe("registered live guard", () => {
  it("updates existing, Kanban-equivalent, new and resumed handlers on the next call", () => {
    const publish = config();
    const existing = [session(), session()];
    for (const enabled of [true, false, true]) {
      publish(JSON.stringify({ schemaVersion: 1, enabled }));
      for (const current of [...existing, session(), session()]) {
        current.notify.mockClear();
        const result = current.evaluate();
        if (enabled) {
          expect(result).toMatchObject({ block: true });
          expect(current.notify).toHaveBeenCalledOnce();
        } else {
          expect(result).toBeUndefined();
          expect(current.notify).not.toHaveBeenCalled();
        }
      }
    }
  });

  it("starts off on the first call when hydrated off", () => {
    const publish = config();
    publish('{"schemaVersion":1,"enabled":false}');
    expect(session().evaluate()).toBeUndefined();
  });

  it.each([
    "",
    "null",
    "false",
    "{}",
    '{"enabled":false}',
    '{"schemaVersion":2,"enabled":false}',
    '{"schemaVersion":1,"enabled":"false"}',
    '{"schemaVersion":1,"enabled":0}',
  ])("fails protected on invalid config %s", (value) => {
    config()(value);
    expect(session().evaluate()).toMatchObject({ block: true });
  });

  it("fails protected with missing config or absent launch path", () => {
    config();
    expect(session().evaluate()).toMatchObject({ block: true });
    vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", undefined);
    expect(session().evaluate()).toMatchObject({ block: true });
  });
});
