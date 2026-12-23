// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { overrideToolPromptWording } from "../piExtensions/pivanToolPromptWording";

const reviewedVersion = "1.11.0";
const review =
  "Review and adjust the Pivan tool-wording override (T1910), then update the pinned originals and reviewed version.";
const bundle = new URL("../../src-tauri/bundled-pi-cli/", import.meta.url);
const packageName = "@earendil-works/pi-coding-agent";
const configured: { dependencies: Record<string, string> } = JSON.parse(
  readFileSync(fileURLToPath(new URL("package.json", bundle)), "utf8"),
);
const pin = configured.dependencies[packageName];

it("pins the bundled Pi version reviewed for the tool-wording override", () => {
  expect(pin, `Bundled Pi changed from ${reviewedVersion} to ${pin}. ${review}`).toBe(
    reviewedVersion,
  );
});

const pi = new URL(`node_modules/${packageName}/`, bundle);
const hasBundle = existsSync(fileURLToPath(pi));
const originalRead = "Use read to examine files instead of cat or sed.";
const originalEdit = "Use edit for targeted changes. Batch changes to one file in a single call.";
const originalWrite = "Use write only for new files or complete rewrites.";
const bashCoreRule = "Use bash for file operations like ls, rg, find";
const contributions = {
  read: { snippet: "Read file contents", guidelines: [originalRead] },
  bash: {
    snippet: "Execute bash commands (ls, grep, find, etc.)",
    guidelines: [
      "You can inspect PI_* environment variables for current model and session details.",
    ],
  },
  edit: {
    snippet:
      "Make precise file edits with exact text replacement, including multiple disjoint edits in one call",
    guidelines: [
      originalEdit,
      "Each edits[].oldText must exactly and uniquely match the original file. Keep matches short and non-overlapping; merge nearby changes without including large unchanged regions.",
    ],
  },
  write: { snippet: "Create or overwrite files", guidelines: [originalWrite] },
};

async function importPi(relative: string) {
  const url = new URL(`dist/core/${relative}`, pi).href;
  return import(/* @vite-ignore */ url);
}

it.skipIf(!hasBundle)(
  `pins the exported tool contributions and rendered prompt${hasBundle ? "" : " (bundle absent; run npm run bundled-pi:prepare)"}`,
  async () => {
    const installed: { version: string } = JSON.parse(
      readFileSync(new URL("package.json", pi), "utf8"),
    );
    expect(installed.version, "Stale Pi bundle. Run npm run bundled-pi:prepare.").toBe(pin);

    const options = {
      cwd: fileURLToPath(bundle),
      selectedTools: Object.keys(contributions),
      toolSnippets: {} as Record<string, string>,
      toolGuidelines: {} as Record<string, string[]>,
    };
    for (const [tool, expected] of Object.entries(contributions)) {
      const module = await importPi(`tools/${tool}.js`);
      const contribution = module[`${tool}ToolSystemPromptContribution`];
      expect(contribution, `Pi's ${tool} prompt contribution changed. ${review}`).toEqual(expected);
      options.toolSnippets[tool] = contribution.snippet;
      options.toolGuidelines[tool] = contribution.guidelines;
    }

    const result = overrideToolPromptWording(options);
    expect(result.missing, review).toEqual([]);
    const { buildSystemPrompt } = await importPi("system-prompt.js");
    const original: string = buildSystemPrompt(options);
    const rendered: string = buildSystemPrompt(result.options);
    for (const text of [originalRead, "Use edit for targeted changes", originalWrite]) {
      expect(rendered, review).not.toContain(text);
    }
    for (const [tool, { snippet }] of Object.entries(contributions)) {
      expect(rendered, review).toContain(`- ${tool}: ${snippet}`);
    }
    for (const text of [
      "When using edit, batch changes to one file in a single call.",
      "write creates or overwrites a whole file.",
      contributions.edit.guidelines[1],
      contributions.bash.guidelines[0],
    ]) {
      expect(rendered.split("\n"), review).toContain(`- ${text}`);
    }
    expect(original.split("\n"), review).toContain(`- ${bashCoreRule}`);
    expect(rendered.split("\n"), review).toContain(`- ${bashCoreRule}`);
  },
);
