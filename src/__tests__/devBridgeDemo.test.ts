import { afterEach, describe, expect, it, vi } from "vitest";
import type { Action } from "@reduxjs/toolkit";
import type { DemoTransport } from "../services/nativeTransport";

const transport = vi.hoisted(() => ({ current: null as Promise<DemoTransport> | null }));
vi.mock("../services/nativeTransport", () => ({
  activeDemoTransport: () => transport.current,
}));

const capture = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../lib/captureSelfScreenshot", () => ({ captureScreenshot: capture.run }));

import {
  DEMO_SCENE_ACTION_TYPES,
  demoCapture,
  demoRunScript,
  demoScenePatch,
  demoStatus,
} from "../app/devBridgeDemo";

function fakeDemo(): DemoTransport {
  return {
    invoke: vi.fn(),
    listen: vi.fn(),
    emit: vi.fn(),
    status: () => ({
      active: true,
      mock: { base: { name: "base.ts" } },
      passthrough: { commands: [], channels: [] },
      unmocked: [{ kind: "invoke", name: "x", count: 1 }],
    }),
    runScript: (name: string) =>
      name === "live"
        ? { ok: true, steps: 3 }
        : { ok: false, error: `unknown demo script: ${name}` },
  } as unknown as DemoTransport;
}

afterEach(() => {
  transport.current = null;
});

describe("demo bridge commands outside demo mode", () => {
  it("refuse status, scene patch and scripts without dispatching", async () => {
    const dispatch = vi.fn();
    await expect(demoStatus()).resolves.toMatchObject({ ok: false, active: false });
    await expect(
      demoScenePatch([{ type: "uiPrefs/cockpitShown" }], dispatch),
    ).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("demo mode is not active"),
    });
    await expect(demoRunScript("live")).resolves.toMatchObject({ ok: false });
    await expect(demoCapture({ out: "/o.png", scale: 2 })).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("demo mode is not active"),
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(capture.run).not.toHaveBeenCalled();
  });
});

describe("demo capture", () => {
  it("defaults to native with the requested scale and selector", async () => {
    transport.current = Promise.resolve(fakeDemo());
    capture.run.mockResolvedValue({ outputPath: "/o.png", pngSignatureOk: true });
    await expect(demoCapture({ out: "/o.png", selector: ".card", scale: 2 })).resolves.toEqual({
      ok: true,
      outputPath: "/o.png",
      pngSignatureOk: true,
      scale: 2,
    });
    expect(capture.run).toHaveBeenCalledWith("/o.png", ".card", {
      defaultMethod: "native",
      method: undefined,
      scale: 2,
    });
  });

  it("forwards an explicit self-dom choice without changing the result label", async () => {
    transport.current = Promise.resolve(fakeDemo());
    capture.run.mockResolvedValueOnce({ captureMethod: "self-dom" });
    await expect(
      demoCapture({ out: "/o.png", scale: 3, method: "self-dom" }),
    ).resolves.toMatchObject({
      ok: true,
      captureMethod: "self-dom",
    });
    expect(capture.run).toHaveBeenLastCalledWith("/o.png", undefined, {
      defaultMethod: "native",
      method: "self-dom",
      scale: 3,
    });
  });

  it.each([
    [{ scale: 2 }, "requires out"],
    [{ out: "/o.png" }, "scale"],
    [{ out: "/o.png", scale: 4 }, "scale"],
    [{ out: "/o.png", scale: 1.5 }, "scale"],
    [{ out: "/o.png", scale: 2, selector: "" }, "selector"],
  ])("refuses %j before capturing", async (request, reason) => {
    transport.current = Promise.resolve(fakeDemo());
    capture.run.mockClear();
    const result = await demoCapture(request);
    expect(result).toMatchObject({ ok: false });
    expect(String(result.error)).toContain(reason);
    expect(capture.run).not.toHaveBeenCalled();
  });
});

describe("demo bridge commands in demo mode", () => {
  it("report the transport status", async () => {
    transport.current = Promise.resolve(fakeDemo());
    await expect(demoStatus()).resolves.toMatchObject({
      ok: true,
      active: true,
      unmocked: [{ name: "x", count: 1 }],
    });
  });

  it("dispatch allowlisted user-intent actions in order through their creators", async () => {
    transport.current = Promise.resolve(fakeDemo());
    const dispatched: Action[] = [];
    const result = await demoScenePatch(
      [
        { type: "selection/taskOpened", payload: { epicId: "E0003", taskPath: "/demo/t" } },
        { type: "uiPrefs/cockpitShown" },
        { type: "uiPrefs/cockpitRailPanelSet", payload: "general" },
      ],
      (action) => dispatched.push(action),
    );
    expect(result).toEqual({
      ok: true,
      applied: ["selection/taskOpened", "uiPrefs/cockpitShown", "uiPrefs/cockpitRailPanelSet"],
    });
    expect(dispatched).toEqual([
      { type: "selection/taskOpened", payload: { epicId: "E0003", taskPath: "/demo/t" } },
      { type: "uiPrefs/cockpitShown", payload: undefined },
      { type: "uiPrefs/cockpitRailPanelSet", payload: "general" },
    ]);
  });

  it.each([
    [
      [{ type: "uiPrefs/cockpitShown" }, { type: "workspace/summaryLoaded", payload: {} }],
      "action 1",
    ],
    [[{ type: "piRpc/textReceived" }], "action 0"],
    [[{ payload: 1 }], "action 0"],
    [[null], "action 0"],
  ])("refuse the whole patch when any action is not allowlisted: %j", async (actions, where) => {
    transport.current = Promise.resolve(fakeDemo());
    const dispatch = vi.fn();
    const result = await demoScenePatch(actions, dispatch);
    expect(result).toMatchObject({ ok: false, allowed: DEMO_SCENE_ACTION_TYPES });
    expect(String(result.error)).toContain(where);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    [[]],
    ["not a list"],
    [Array.from({ length: 51 }, () => ({ type: "uiPrefs/cockpitShown" }))],
  ])("refuse empty, non-list or oversized patches", async (actions) => {
    transport.current = Promise.resolve(fakeDemo());
    await expect(demoScenePatch(actions, vi.fn())).resolves.toMatchObject({ ok: false });
  });

  it("allows only user-intent action names, never fact or data writers", () => {
    for (const type of DEMO_SCENE_ACTION_TYPES)
      expect(type).toMatch(
        /^(selection|tabs|harness|uiPrefs)\/(epicSelected|taskOpened|tabActivated|liveSessionChanged|cockpit\w+|sidebar\w+|filesSubtabChanged|kanbanDetail\w+|smokeScreenshotSelected)$/,
      );
  });

  it("run named scripts and refuse unknown ones", async () => {
    transport.current = Promise.resolve(fakeDemo());
    await expect(demoRunScript("live")).resolves.toEqual({ ok: true, script: "live", steps: 3 });
    await expect(demoRunScript("nope")).resolves.toMatchObject({ ok: false });
    await expect(demoRunScript("")).resolves.toMatchObject({ ok: false });
  });
});
