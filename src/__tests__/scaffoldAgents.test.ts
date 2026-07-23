import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scaffoldRoot = resolve(__dirname, "../../src-tauri/workspace-scaffold");
const scaffoldAgents = readFileSync(resolve(scaffoldRoot, "AGENTS.md"), "utf8");
const cleanCodeSkill = readFileSync(
  resolve(scaffoldRoot, ".agents/skills/clean-code/SKILL.md"),
  "utf8",
);
const taskSkill = readFileSync(resolve(scaffoldRoot, ".agents/skills/rh-task/SKILL.md"), "utf8");
const epicSkill = readFileSync(resolve(scaffoldRoot, ".agents/skills/rh-epic/SKILL.md"), "utf8");
const scaffoldOwnership = JSON.parse(
  readFileSync(resolve(scaffoldRoot, "scaffold-ownership.json"), "utf8"),
) as { files: Array<{ path: string; ownership: string }> };
const scaffoldPlugins = readFileSync(resolve(scaffoldRoot, ".agents/skills/plugins.json"), "utf8");

describe("workspace scaffold AGENTS.md skill read guidance", () => {
  it("matches the canonical baseline task-skill read contract", () => {
    expect(scaffoldAgents).toContain(
      "Core Pivan task/epic/state/conflict guidance lives in `.agents/skills/`",
    );
    expect(scaffoldAgents).toContain("### Baseline skill reads for traceability");
    expect(scaffoldAgents).toContain(
      "At session start or resume in this workspace, explicitly read these skill docs",
    );
    expect(scaffoldAgents).toContain("`.agents/skills/rh-task/SKILL.md`");
    expect(scaffoldAgents).toContain("`.agents/skills/rh-task/task-state.md`");
  });

  it("keeps helper reads scoped instead of loading every skill", () => {
    expect(scaffoldAgents).toContain("Do not read every skill at startup");
    expect(scaffoldAgents).toContain("read helper refs only when their workflow is invoked");
  });

  it("requires clean-code only for coding, refactoring, or new-epic creation", () => {
    expect(scaffoldAgents).toContain("### Conditional clean-code read");
    expect(scaffoldAgents).toContain(
      "Before coding/refactoring or creating a new epic, explicitly read `.agents/skills/clean-code/SKILL.md` with the read tool",
    );
    expect(scaffoldAgents).toContain("not a universal startup read");
    expect(scaffoldAgents).toContain(
      "docs-only, research-only, bounded mechanical work, and ordinary task creation in an existing epic are exempt",
    );

    const baselineReadSection = scaffoldAgents
      .split("### Baseline skill reads for traceability")[1]
      ?.split("### Conditional clean-code read")[0];
    expect(baselineReadSection).not.toContain("clean-code");

    expect(taskSkill).toContain("## Clean-code preread before implementation");
    expect(taskSkill).toContain(
      "Before the first implementation or refactoring edit to source, tests, scripts, schemas, build/config implementation, or packaged behavior",
    );
    expect(taskSkill).toContain("Docs-only, research-only, and bounded mechanical work are exempt");
    expect(epicSkill).toContain(
      "Before drafting a new epic's goal, scope, responsibility, or workstream-boundary contract",
    );
    expect(epicSkill).toContain(
      "This applies only to new-epic creation, not selecting an epic or creating an ordinary task in an existing epic",
    );
  });

  it("embeds a scaffold-owned, registry-independent balanced clean-code skill", () => {
    expect(cleanCodeSkill).toMatch(/^---\nname: clean-code\ndescription: >/);
    expect(cleanCodeSkill).toContain("## Separation of concerns first");
    expect(cleanCodeSkill).toContain("## Contextual heuristics, not laws");
    expect(cleanCodeSkill).toContain("## Forming a new epic");
    expect(cleanCodeSkill).toContain("TDD can be useful");
    expect(cleanCodeSkill).toContain("Do not require micro-functions");

    expect(scaffoldOwnership.files).toContainEqual({
      path: ".agents/skills/clean-code/SKILL.md",
      ownership: "scaffold-owned",
    });
    expect(scaffoldPlugins).not.toContain("clean-code");
  });
});
