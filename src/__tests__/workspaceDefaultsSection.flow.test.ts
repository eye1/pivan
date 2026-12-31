import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorkspaceDefaultsSection } from "../features/session-launch/prompts/workspaceDefaultsSection";
import { buildDutySessionPrompt } from "../features/session-launch/prompts/dutySessionPrompt";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { readWorkspaceFile } from "../services/workspace";
import { bundledPrompt } from "./fixtures/bundledPrompts";

vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: vi.fn(async (id) => bundledPrompt(id)),
}));
vi.mock("../services/workspace", () => ({ readWorkspaceFile: vi.fn() }));

const path = "/ws/coordinator-defaults.md";
const defaults = "# Defaults\n\n- Keep `{{epicId}}` literal.\n\n```text\nfenced\n```\n";
const epic = {
  id: "E0007",
  slug: "fixture",
  path: "/ws/epics/E0007-fixture",
  statusText: "In progress",
};

beforeEach(() => {
  vi.mocked(readWorkspaceFile).mockReset().mockResolvedValue(defaults);
});

describe("workspace defaults in assistant prompts", () => {
  it("carries the whole file literally", async () => {
    const section = await buildWorkspaceDefaultsSection("/ws");
    expect(readWorkspaceFile).toHaveBeenCalledExactlyOnceWith(path);
    expect(section).toContain(path);
    expect(section).toContain(["````text", defaults.trimEnd(), "````"].join("\n"));
  });

  it("points at a file over 12,000 characters instead of cutting it", async () => {
    vi.mocked(readWorkspaceFile).mockResolvedValue("y".repeat(12_000));
    expect(await buildWorkspaceDefaultsSection("/ws")).toContain("y".repeat(12_000));
    const long = "x".repeat(12_001);
    vi.mocked(readWorkspaceFile).mockResolvedValue(long);
    const section = await buildWorkspaceDefaultsSection("/ws");
    expect(section).toContain(path);
    expect(section).toContain(String(long.length));
    expect(section).not.toContain("xxx");
  });

  it("says so when the file cannot be read or no workspace is loaded", async () => {
    vi.mocked(readWorkspaceFile).mockRejectedValue(new Error("missing"));
    expect(await buildWorkspaceDefaultsSection("/ws")).toContain(
      `No workspace defaults could be read at \`${path}\``,
    );
    vi.mocked(readWorkspaceFile).mockClear();
    expect(await buildWorkspaceDefaultsSection(null)).toContain("No workspace defaults");
    expect(readWorkspaceFile).not.toHaveBeenCalled();
  });

  it.each([
    ["Duty", () => buildDutySessionPrompt(epic, "/ws")],
    [
      "an assistant with an epic",
      () =>
        buildWorkspaceEpicAssistantPrompt({
          epic,
          workspaceRoot: "/ws",
          assistantTemplate: "builtin:coordinator",
        }),
    ],
    [
      "an assistant without an epic",
      () =>
        buildWorkspaceEpicAssistantPrompt({
          workspaceRoot: "/ws",
          assistantTemplate: "builtin:coordinator",
        }),
    ],
  ])("is part of the prompt for %s, and a failed read does not block it", async (_name, build) => {
    expect(await build()).toContain("Keep `{{epicId}}` literal.");
    vi.mocked(readWorkspaceFile).mockRejectedValue(new Error("missing"));
    expect(await build()).toContain("No workspace defaults could be read");
  });
});
