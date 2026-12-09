import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bundledGuidedCreatePrompts, bundledPrompt } from "./fixtures/bundledPrompts";
import { buildGuidedCreateTaskPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptAssembly";
import {
  buildWorkspaceGuidedCreateTaskPrompt,
  prepareGuidedCreateTaskLaunchPrompt,
} from "../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import type { GuidedCreateTaskIntake } from "../features/session-launch/prompts/guidedTaskCreation";
import type { WorkspaceSummary } from "../types";

vi.mock("../services/promptTemplates", () => ({ readBundledPromptTemplate: vi.fn() }));
const workspace: WorkspaceSummary = { root: "/fixture", epics: [], repos: [] };
const now = new Date("2026-11-13T08:00:00Z");
const intake: GuidedCreateTaskIntake = {
  idea: "Literal operator {{imageManifestBlock}}",
  category: "general",
  target: { mode: "new" },
};
const images = [
  {
    id: "{{inputContextBlock}} ' ````",
    name: "never-projected.png",
    tempPath: "/fixture/spaces ' \" {{imageManifestBlock}} ````.png",
    mimeType: "image/png",
    byteSize: 68,
  },
  {
    id: "second",
    name: "also-not-data.png",
    tempPath: "/fixture/second.png",
    mimeType: "image/png",
    byteSize: 69,
  },
];
const screenshotHeading = "## Submitted screenshots —";
const autostartHeading = "## Autostart implementation —";
function manifest(prompt: string) {
  const block = prompt.split("### Image manifest — app-provided data\n\n")[1];
  const match = /^(`{3,})json\n([\s\S]*?)\n\1\n/.exec(block);
  expect(match).not.toBeNull();
  expect(match![1].length).toBeGreaterThan(4);
  return JSON.parse(match![2]);
}

beforeEach(() => {
  vi.mocked(readBundledPromptTemplate)
    .mockReset()
    .mockImplementation(async (id) => bundledPrompt(id));
});

describe("conditional compiled Create assets", () => {
  for (const attached of [undefined, [], images]) {
    it.each([undefined, false, true])(
      `composes ${attached?.length ? "populated" : attached ? "empty" : "absent"} images with opt-in=%s once in order`,
      async (autostartImplementation) => {
        const input = {
          workspace,
          now,
          intake: { ...intake, images: attached, autostartImplementation },
        };
        const direct = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), input);
        const native = await buildWorkspaceGuidedCreateTaskPrompt(input);
        expect(native).toBe(direct);
        expect(native.split(screenshotHeading)).toHaveLength(attached?.length ? 2 : 1);
        expect(native.split(autostartHeading)).toHaveLength(autostartImplementation ? 2 : 1);
        if (attached?.length) {
          expect(manifest(native)).toEqual(
            attached.map(({ id, mimeType, byteSize, tempPath }) => ({
              id,
              mimeType,
              byteSize,
              sourcePath: tempPath,
            })),
          );
          for (const image of attached) expect(native).not.toContain(image.name);
          if (autostartImplementation)
            expect(native.indexOf(screenshotHeading)).toBeLessThan(
              native.indexOf(autostartHeading),
            );
        }
      },
    );
  }

  it("preloads real assets and rerenders repeated staged images synchronously with stable time and no I/O", async () => {
    const prepared = await prepareGuidedCreateTaskLaunchPrompt({ workspace, now, intake });
    expect(readBundledPromptTemplate).toHaveBeenCalledTimes(3);
    const staged = images.map((image) => ({
      ...image,
      tempPath: image.tempPath.replace("/fixture/", "/session-staged/"),
    }));
    const first = prepared.withImages(staged);
    expect(typeof first).toBe("string");
    expect(prepared.withImages(staged)).toBe(first);
    expect(first.startsWith(prepared.prompt)).toBe(true);
    expect(first).toContain(now.toISOString());
    expect(manifest(first).map((image: { sourcePath: string }) => image.sourcePath)).toEqual(
      staged.map((image) => image.tempPath),
    );
    expect(prepared.withImages([])).toBe(prepared.prompt);
    expect(readBundledPromptTemplate).toHaveBeenCalledTimes(3);
  });

  it("validates intake before native reads", async () => {
    await expect(
      prepareGuidedCreateTaskLaunchPrompt({ workspace, intake: { ...intake, idea: "" } }),
    ).rejects.toThrow();
    expect(readBundledPromptTemplate).not.toHaveBeenCalled();
  });

  it.each([
    "guided-create-task",
    "guided-create-image-retention",
    "guided-create-autostart-handoff",
  ] as const)(
    "rejects read failure for %s before returning a prepared launch",
    async (failedId) => {
      vi.mocked(readBundledPromptTemplate).mockImplementation(async (id) => {
        if (id === failedId) throw new Error(`unavailable ${id}`);
        return bundledPrompt(id);
      });
      await expect(prepareGuidedCreateTaskLaunchPrompt({ workspace, intake })).rejects.toThrow(
        `unavailable ${failedId}`,
      );
    },
  );

  it.each([
    ["guided-create-image-retention", "missing manifest", /required placeholder/],
    ["guided-create-image-retention", "{{unknown}}", /unknown placeholder/],
    ["guided-create-autostart-handoff", "{{unknown}}", /unknown placeholder/],
    ["guided-create-autostart-handoff", "{{broken", /unresolved placeholder/],
  ] as const)(
    "rejects invalid %s even before optional tails are requested",
    async (failedId, content, error) => {
      vi.mocked(readBundledPromptTemplate).mockImplementation(async (id) => ({
        ...bundledPrompt(id),
        ...(id === failedId ? { content } : {}),
      }));
      await expect(prepareGuidedCreateTaskLaunchPrompt({ workspace, intake })).rejects.toThrow(
        error,
      );
    },
  );

  it("routes screenshot and handoff details to existing source owners", () => {
    const assets = bundledGuidedCreatePrompts();
    for (const [asset, path, heading] of [
      [assets.imageRetention, "task/task-lifecycle.md", "Create a new task"],
      [assets.autostartHandoff, "task/SKILL.md", "Unified run contract"],
    ] as const) {
      expect(asset.content).toContain(`\`${path}\` → ${heading}`);
      const owner = readFileSync(`src-tauri/harness-skills/.agents/skills/${path}`, "utf8");
      expect(owner).toContain(`## ${heading}\n`);
    }
    expect(assets.autostartHandoff.content).not.toContain("{{");
  });
});
