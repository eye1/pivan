import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scaffoldAgents = readFileSync(
  resolve(__dirname, "../../src-tauri/workspace-scaffold/AGENTS.md"),
  "utf8",
);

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
});
