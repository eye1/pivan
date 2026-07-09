import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scaffoldAgents = readFileSync(
  resolve(__dirname, "../../src-tauri/workspace-scaffold/AGENTS.md"),
  "utf8",
);

describe("workspace scaffold AGENTS.md skill read guidance", () => {
  it("delegates mandatory skill reads to prompt-specific workflows", () => {
    expect(scaffoldAgents).toContain(
      "Core Pivan task/epic/state/conflict guidance lives in `.agents/skills/`",
    );
    expect(scaffoldAgents).toContain("### Workflow-specific skill reads");
    expect(scaffoldAgents).toContain(
      "Prompt-specific workflows and invoked subflows own the mandatory prereads",
    );
    expect(scaffoldAgents).toContain(
      "When a workflow names required skill/helper files, read them explicitly with the read tool",
    );
  });

  it("does not require universal rh-task/task-state reads at generic startup", () => {
    expect(scaffoldAgents).not.toContain("### Baseline skill reads for traceability");
    expect(scaffoldAgents).not.toContain(
      "At session start or resume in this workspace, explicitly read these skill docs",
    );
    expect(scaffoldAgents).not.toContain(
      "explicitly read these skill docs with the read tool so GUI Skills & Commands read tracking has real read activity: `.agents/skills/rh-task/SKILL.md` and `.agents/skills/rh-task/task-state.md`",
    );
  });
});
