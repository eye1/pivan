import { describe, expect, it } from "vitest";
import {
  composeDemoMock,
  DemoMockError,
  selectDemoResponse,
  validateDemoMock,
  validateDemoOverlay,
} from "../demo/mockFormat";

const base = {
  schema: "pivan.demo-mock.v1",
  commands: {
    scan_current_workspace: { value: { root: "/demo" } },
    read_log_tail: { value: "log" },
  },
  channels: ["pi-rpc:response", "ci-monitor:snapshot"],
  scripts: { live: [{ channel: "pi-rpc:response", payload: 1 }] },
};

function compose(...overlays: unknown[]) {
  return composeDemoMock(
    { source: { name: "base.json" }, value: base },
    overlays.map((value, index) => ({ source: { name: `overlay-${index + 1}.json` }, value })),
  );
}

function errorOf(action: () => unknown): DemoMockError {
  try {
    action();
  } catch (error) {
    if (error instanceof DemoMockError) return error;
    throw error;
  }
  throw new Error("expected a DemoMockError");
}

describe("demo overlays", () => {
  it("adds, replaces and removes commands, channels and scripts in order", () => {
    const mock = compose(
      {
        schema: "pivan.demo-overlay.v1",
        commands: { read_log_tail: { value: "replaced" }, get_storage_usage: { value: 1 } },
        channels: { add: ["show-about"] },
      },
      {
        schema: "pivan.demo-overlay.v1",
        commands: { scan_current_workspace: null },
        channels: { remove: ["ci-monitor:snapshot"] },
        scripts: { live: null },
      },
    );
    expect(mock.commands).toEqual({
      read_log_tail: { value: "replaced" },
      get_storage_usage: { value: 1 },
    });
    expect(mock.channels).toEqual(["pi-rpc:response", "show-about"]);
    expect(mock.scripts).toEqual({});
  });

  it("starts from an empty base", () => {
    const mock = compose({
      schema: "pivan.demo-overlay.v1",
      base: null,
      commands: { get_about_info: { value: {} } },
    });
    expect(mock).toEqual({
      schema: "pivan.demo-mock.v1",
      commands: { get_about_info: { value: {} } },
      channels: [],
      scripts: {},
    });
  });

  it("never mutates its inputs", () => {
    const snapshot = JSON.stringify(base);
    compose({ schema: "pivan.demo-overlay.v1", commands: { read_log_tail: null } });
    expect(JSON.stringify(base)).toBe(snapshot);
  });

  it("names the overlay whose removal leaves a script on an undeclared channel", () => {
    const error = errorOf(() =>
      compose({ schema: "pivan.demo-overlay.v1", channels: { remove: ["pi-rpc:response"] } }),
    );
    expect(error.source).toBe("overlay-1.json");
    expect(error.path).toBe("$.scripts.live[0].channel");
  });
});

describe("demo mock validation errors name file and field", () => {
  it.each([
    [{ ...base, schema: "v0" }, "$.schema"],
    [{ ...base, extra: 1 }, "$.extra"],
    [{ ...base, commands: [] }, "$.commands"],
    [{ ...base, commands: { "Bad Name": { value: 1 } } }, '$.commands["Bad Name"]'],
    [{ ...base, commands: { a_b: { value: 1, error: "x" } } }, "$.commands.a_b"],
    [{ ...base, commands: { a_b: { sequence: [] } } }, "$.commands.a_b.sequence"],
    [{ ...base, commands: { a_b: { error: "" } } }, "$.commands.a_b.error"],
    [{ ...base, commands: { a_b: { value: 1, delayMs: -1 } } }, "$.commands.a_b.delayMs"],
    [{ ...base, commands: { a_b: { cases: [] } } }, "$.commands.a_b.cases"],
    [{ ...base, commands: { a_b: { cases: [{ value: 1 }] } } }, "$.commands.a_b.cases[0].match"],
    [{ ...base, commands: { a_b: { cases: [{ match: {} }] } } }, "$.commands.a_b.cases[0]"],
    [{ ...base, channels: "x" }, "$.channels"],
    [{ ...base, channels: [1] }, "$.channels[0]"],
    [
      { ...base, scripts: { live: [{ channel: "nope", payload: 1 }] } },
      "$.scripts.live[0].channel",
    ],
    [{ ...base, scripts: { live: [{ channel: "pi-rpc:response" }] } }, "$.scripts.live[0].payload"],
  ])("%#: %j", (value, path) => {
    const error = errorOf(() => validateDemoMock(value, "base.json"));
    expect(error.source).toBe("base.json");
    expect(error.path).toBe(path);
    expect(error.message.startsWith(`base.json: ${path}: `)).toBe(true);
  });

  it.each([
    [{ schema: "pivan.demo-mock.v1" }, "$.schema"],
    [{ schema: "pivan.demo-overlay.v1", base: {} }, "$.base"],
    [{ schema: "pivan.demo-overlay.v1", channels: { keep: [] } }, "$.channels.keep"],
    [
      { schema: "pivan.demo-overlay.v1", commands: { x_y: { nothing: 1 } } },
      "$.commands.x_y.nothing",
    ],
    [{ schema: "pivan.demo-overlay.v1", scripts: { s: {} } }, "$.scripts.s"],
    [[], "$"],
  ])("overlay %#: %j", (value, path) => {
    const error = errorOf(() => validateDemoOverlay(value, "mine.json"));
    expect(error.source).toBe("mine.json");
    expect(error.path).toBe(path);
  });
});

describe("demo response selection", () => {
  const entry = {
    cases: [
      { match: { path: "/a", deep: { x: [1] } }, value: "deep" },
      { match: { path: "/a" }, value: "a" },
    ],
    default: { value: "other" },
  };
  it("matches the first case by deep equality of the named fields", () => {
    expect(selectDemoResponse(entry, { path: "/a", deep: { x: [1] }, extra: 1 })).toEqual({
      match: { path: "/a", deep: { x: [1] } },
      value: "deep",
    });
    expect(selectDemoResponse(entry, { path: "/a" })).toMatchObject({ value: "a" });
    expect(selectDemoResponse(entry, { path: "/b" })).toEqual({ value: "other" });
    expect(selectDemoResponse(entry, undefined)).toEqual({ value: "other" });
  });
  it("has no response without a default or entry", () => {
    expect(selectDemoResponse({ cases: entry.cases }, { path: "/b" })).toBeNull();
    expect(selectDemoResponse(undefined, {})).toBeNull();
  });
});
