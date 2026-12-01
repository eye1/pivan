// Committed demo scenes (T1897): every scene validates, uses only allowlisted scene actions and
// bridge gestures, names its captures uniquely, and contains no real identities or paths.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_SCENE_ACTION_TYPES } from "../app/devBridgeDemo";
import {
  DEFAULT_WINDOW,
  parseDemoScene,
  sceneNameFromFile,
  sceneOutputFiles,
} from "../demo/sceneFormat";

const folder = join(__dirname, "../../demo/scenes");
const files = readdirSync(folder).filter((name) => name.endsWith(".json"));
const BLOG_SHOTS = [
  "01-kanban-board",
  "02-task-cockpit",
  "03-guided-create",
  "04-epic-assistant",
  "05-indicators",
  "06-smoke-screenshots",
  "07-live-session",
  "08-kanban-analytics",
];

/** Real identities and paths that must never appear in a committed scene. */
const DENYLIST =
  /\/Users\/|\/home\/[a-z]|Library\/Application Support|\beye1\b|codexa|github\.com|pivan-workspace|@[a-z0-9-]+\.[a-z]{2,}/i;

const read = (name: string) => readFileSync(join(folder, name), "utf8");

describe("committed demo scenes", () => {
  it("include the eight blog shots, one overlay variant and one empty-base scene", () => {
    const names = files.map((name) => name.replace(".json", ""));
    expect(names).toEqual(expect.arrayContaining(BLOG_SHOTS));
    const scenes = files.map((name) => parseDemoScene(JSON.parse(read(name)), name));
    expect(scenes.some((scene) => scene.mock.overlays.length > 0)).toBe(true);
    expect(scenes.some((scene) => scene.mock.base === null)).toBe(true);
  });

  it.each(files)("%s validates and renders at the default 1440x920 at 2x", (name) => {
    const scene = parseDemoScene(JSON.parse(read(name)), name);
    expect(scene.window).toEqual(DEFAULT_WINDOW);
    expect(sceneNameFromFile(name)).toBe(name.replace(".json", ""));
    expect(sceneOutputFiles(name.replace(".json", ""), scene).length).toBeGreaterThan(1);
  });

  it.each(files)("%s replays only allowlisted scene actions", (name) => {
    const scene = parseDemoScene(JSON.parse(read(name)), name);
    for (const step of scene.steps)
      if ("scenePatch" in step)
        for (const action of step.scenePatch)
          expect(DEMO_SCENE_ACTION_TYPES, `${name}: ${action.type}`).toContain(action.type);
  });

  it.each(files)("%s contains only fictional identities and paths", (name) => {
    expect(read(name)).not.toMatch(DENYLIST);
  });

  it("the denylist catches each category it names", () => {
    for (const sample of [
      "/Users/x",
      "~/Library/Application Support/a",
      "eye1",
      "github.com/a",
      "pivan-workspace",
      "ada@example.org",
    ])
      expect(DENYLIST.test(sample), sample).toBe(true);
  });
});
