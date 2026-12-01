import { describe, expect, it } from "vitest";
import {
  DemoSceneError,
  parseDemoScene,
  sceneNameFromFile,
  sceneOutputFiles,
} from "../demo/sceneFormat";

const good = {
  schemaVersion: 1,
  steps: [
    { scenePatch: [{ type: "uiPrefs/cockpitShown" }] },
    { bridge: "click-selector", selector: ".a" },
    { waitForText: "Ready", timeoutMs: 5000 },
    { capture: "board" },
  ],
};

function errorOf(value: unknown): DemoSceneError {
  try {
    parseDemoScene(value, "scene.json");
  } catch (error) {
    if (error instanceof DemoSceneError) return error;
    throw error;
  }
  throw new Error("expected a DemoSceneError");
}

describe("demo scene validation", () => {
  it("fills defaults: base mock, 1440x920 at 2x, indexes, waits and settle", () => {
    const scene = parseDemoScene(good, "scene.json");
    expect(scene.mock).toEqual({ base: "default", overlays: [] });
    expect(scene.window).toEqual({ width: 1440, height: 920, scale: 2 });
    expect(scene.steps[1]).toEqual({ bridge: "click-selector", selector: ".a", index: 0 });
    expect(scene.steps[3]).toEqual({ capture: "board", selector: null, settleMs: 400 });
  });

  it("accepts an empty base, overlay paths and inline overlays", () => {
    const scene = parseDemoScene(
      {
        ...good,
        window: { width: 1280, height: 800, scale: 1 },
        mock: {
          base: null,
          overlays: ["mine.json", { schema: "pivan.demo-overlay.v1", commands: { x: null } }],
        },
      },
      "scene.json",
    );
    expect(scene.mock.base).toBeNull();
    expect(scene.mock.overlays).toHaveLength(2);
    expect(scene.window.scale).toBe(1);
  });

  it("accepts a window method and a per-capture override", () => {
    const scene = parseDemoScene(
      { ...good, window: { method: "self-dom" }, steps: [{ capture: "shot", method: "native" }] },
      "scene.json",
    );
    expect(scene.window.method).toBe("self-dom");
    expect(scene.steps[0]).toMatchObject({ method: "native" });
  });

  it.each([
    [{ ...good, schemaVersion: 2 }, "$.schemaVersion"],
    [{ ...good, extra: 1 }, "$.extra"],
    [{ ...good, steps: [] }, "$.steps"],
    [{ ...good, steps: [{ scenePatch: [{ type: "uiPrefs/cockpitShown" }] }] }, "$.steps"],
    [{ ...good, window: { width: 100 } }, "$.window.width"],
    [{ ...good, window: { scale: 4 } }, "$.window.scale"],
    [{ ...good, window: { scale: 1.5 } }, "$.window.scale"],
    [{ ...good, window: { method: "window" } }, "$.window.method"],
    [{ ...good, mock: { base: "other" } }, "$.mock.base"],
    [{ ...good, mock: { overlays: [42] } }, "$.mock.overlays[0]"],
    [{ ...good, mock: { overlays: [{ schema: "wrong" }] } }, "$.mock.overlays[0].schema"],
  ])("refuses %j naming %s", (scene, path) => {
    const error = errorOf(scene);
    expect(error.source).toContain("scene.json");
    expect(error.path).toContain(path);
  });

  it.each([
    [{ bridge: "raw", selector: ".a" }, "$.steps[0].bridge"],
    [{ bridge: "dispatch", selector: ".a" }, "$.steps[0].bridge"],
    [{ bridge: "capture-self", selector: ".a" }, "$.steps[0].bridge"],
    [{ bridge: "set-window-bounds", selector: ".a" }, "$.steps[0].bridge"],
    [{ bridge: "click-selector" }, "$.steps[0].selector"],
    [{ bridge: "click-selector", selector: ".a", value: "x" }, "$.steps[0].value"],
    [{ bridge: "set-input-value", selector: ".a" }, "$.steps[0].value"],
    [{ bridge: "click-selector", selector: ".a", index: -1 }, "$.steps[0].index"],
    [{ scenePatch: [] }, "$.steps[0].scenePatch"],
    [{ scenePatch: [{ type: "not an action" }] }, "$.steps[0].scenePatch[0].type"],
    [{ scenePatch: [{ type: "a/b", sneaky: 1 }] }, "$.steps[0].scenePatch[0].sneaky"],
    [{ runScript: "" }, "$.steps[0].runScript"],
    [{ waitForText: "x", timeoutMs: 5 }, "$.steps[0].timeoutMs"],
    [{ waitForSelector: ".a", timeoutMs: 999999 }, "$.steps[0].timeoutMs"],
    [{ capture: "Bad Name" }, "$.steps[0].capture"],
    [{ capture: "a", settleMs: 99999 }, "$.steps[0].settleMs"],
    [{ capture: "a", selector: "" }, "$.steps[0].selector"],
    [{ capture: "a", method: null }, "$.steps[0].method"],
    [{ capture: "a", bridge: "click-selector" }, "$.steps[0]"],
    [{ unknown: true }, "$.steps[0]"],
  ])("refuses the step %j naming %s", (step, path) => {
    const error = errorOf({ schemaVersion: 1, steps: [step, { capture: "end" }] });
    expect(error.path).toContain(path);
  });

  it("requires a capture and unique capture names", () => {
    expect(errorOf({ schemaVersion: 1, steps: [{ runScript: "live" }] }).path).toBe("$.steps");
    const twice = errorOf({ schemaVersion: 1, steps: [{ capture: "a" }, { capture: "a" }] });
    expect(twice.path).toBe("$.steps[1].capture");
    expect(twice.message).toContain("scene.json: $.steps[1].capture:");
  });
});

describe("demo scene output naming", () => {
  it("derives the scene name from the file and names outputs <scene>-<capture>.png", () => {
    expect(sceneNameFromFile("/x/demo/scenes/01-board.json")).toBe("01-board");
    const scene = parseDemoScene(
      {
        schemaVersion: 1,
        steps: [{ capture: "wide" }, { runScript: "live" }, { capture: "tall" }],
      },
      "s.json",
    );
    expect(sceneOutputFiles("01-board", scene)).toEqual([
      "01-board-wide.png",
      "01-board-tall.png",
      "01-board-manifest.json",
    ]);
  });

  it.each(["Board.json", "a b.json", "a--b.json", "-a.json", "a.txt"])(
    "refuses the scene file name %s",
    (file) => {
      expect(() => sceneNameFromFile(file)).toThrow(DemoSceneError);
    },
  );
});
