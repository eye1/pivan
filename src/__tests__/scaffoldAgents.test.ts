import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scaffoldRoot = resolve(__dirname, "../../src-tauri/workspace-scaffold");
const scaffoldAgents = readFileSync(resolve(scaffoldRoot, "AGENTS.md"), "utf8");
const cleanCodeSkill = readFileSync(
  resolve(scaffoldRoot, ".agents/skills/clean-code/SKILL.md"),
  "utf8",
);
const deliveryEngineeringSkill = readFileSync(
  resolve(scaffoldRoot, ".agents/skills/delivery-engineering/SKILL.md"),
  "utf8",
);
const taskSkill = readFileSync(resolve(scaffoldRoot, ".agents/skills/rh-task/SKILL.md"), "utf8");
const bashCliSkill = readFileSync(
  resolve(scaffoldRoot, ".agents/skills/bash-cli/SKILL.md"),
  "utf8",
);
const epicSkill = readFileSync(resolve(scaffoldRoot, ".agents/skills/rh-epic/SKILL.md"), "utf8");
const kanbanPrompt = readFileSync(
  resolve(scaffoldRoot, ".agents/prompts/kanban-dispatcher.md"),
  "utf8",
);
const scaffoldOwnership = JSON.parse(
  readFileSync(resolve(scaffoldRoot, "scaffold-ownership.json"), "utf8"),
) as { files: Array<{ path: string; ownership: string }> };
const scaffoldPlugins = readFileSync(resolve(scaffoldRoot, ".agents/skills/plugins.json"), "utf8");

describe("workspace scaffold AGENTS.md skill read guidance", () => {
  it("matches the canonical baseline task-skill read contract", () => {
    expect(scaffoldAgents).toContain(
      "Canonical task/epic/state/conflict guidance lives in `.agents/skills/`",
    );
    expect(scaffoldAgents).toContain("### Baseline skill reads for traceability");
    expect(scaffoldAgents).toContain("At session start or resume, explicitly read");
    expect(scaffoldAgents).toContain("`.agents/skills/rh-task/SKILL.md`");
    expect(scaffoldAgents).toContain("`.agents/skills/rh-task/task-state.md`");
  });

  it("resolves canonical references through the installed harness, not workspace copies", () => {
    expect(taskSkill).toContain("pivan-harness docs path checklist-schema.md");
    expect(taskSkill).not.toContain("../../../docs/checklist-schema.md");
    const hygiene = readFileSync(resolve(scaffoldRoot, ".agents/commands/rh-hygiene.md"), "utf8");
    expect(hygiene).toContain("pivan-harness docs path workspace-hygiene.md");
    expect(scaffoldOwnership.files.some((file) => file.path.startsWith("docs/"))).toBe(false);
  });

  it("keeps helper reads scoped instead of loading every skill", () => {
    expect(scaffoldAgents).toContain("not every skill at startup");
    expect(scaffoldAgents).toContain("Read helper references only when invoked");
  });

  it("routes engineering reads by new-epic or validation need, not universally at startup", () => {
    expect(scaffoldAgents).toContain("### Conditional engineering skill reads");
    expect(scaffoldAgents).toContain(
      "Before coding/refactoring, explicitly read `.agents/skills/clean-code/SKILL.md`",
    );
    expect(scaffoldAgents).toContain(
      "Before designing/creating a new epic, explicitly read both that skill and `.agents/skills/delivery-engineering/SKILL.md`",
    );
    expect(scaffoldAgents).toContain("Use the read tool.");
    expect(scaffoldAgents).toContain(
      "Docs-only, research-only and bounded mechanical work is exempt unless it grows into implementation",
    );
    expect(scaffoldAgents).toContain(
      "ordinary task creation in an existing epic does not trigger new-epic reads",
    );

    const baselineReadSection = scaffoldAgents
      .split("### Baseline skill reads for traceability")[1]
      ?.split("### Conditional engineering skill reads")[0];
    expect(baselineReadSection).not.toContain("clean-code");
    expect(baselineReadSection).not.toContain("delivery-engineering");

    expect(taskSkill).toContain("## Clean-code preread before implementation");
    expect(taskSkill).toContain(
      "Before the first source/test/script/schema/build/config/packaged-behavior implementation or refactoring edit",
    );
    expect(taskSkill).toContain("Read `delivery-engineering` for CI bottleneck");
    expect(scaffoldAgents).toContain("For validation selection, heavier tests/process");
    expect(taskSkill).toContain("explicit full-profile, local-only/platform/build/artifact");
    expect(kanbanPrompt).not.toContain("delivery-engineering");
    expect(epicSkill).toContain(
      "Before drafting a new epic's goal, scope, responsibility, or workstream-boundary contract",
    );
    expect(epicSkill).toContain(
      "explicitly read both `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md`",
    );
    expect(epicSkill).toContain(
      "This applies only to new-epic creation, not selecting an epic or creating an ordinary task in an existing epic",
    );
  });

  it("keeps bash-cli long-path multi-file search guidance explicit and bounded", () => {
    expect(bashCliSkill).toContain("multi-file `rg`/grep/search");
    expect(bashCliSkill).toContain("pipelines over long exact roots");
    expect(bashCliSkill).toContain("make grouped file output the default");
    expect(bashCliSkill).toContain(
      "rg -n --heading --max-columns 220 -- '<pattern>' \"$repo/src\" | head -n 200",
    );
    expect(bashCliSkill).toContain("not required for every single-file or small `rg` search");
    expect(bashCliSkill).toContain("instead of changing directories or dropping exact roots");

    expect(scaffoldOwnership.files).toContainEqual({
      path: ".agents/skills/bash-cli/SKILL.md",
      ownership: "scaffold-owned",
    });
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

  it("keeps the qualitative small-batch alarm canonical without expanding startup/coder reads", () => {
    const section = deliveryEngineeringSkill
      .split("## Small-batch planning and scope alarms\n")[1]
      ?.split("\n## ")[0];
    const scenarios = {
      "complete reversible outcome":
        /independently verifiable, inspectable and economical to reject or revert/,
      "early feedback": /Keep WIP low and seek early operator feedback/,
      "phases are not independent delivery":
        /Many commits or checklist phases do not turn one giant delivery into small batches/,
      "staged migration": /independently safe staged deliveries/,
      "no numeric classifier": /not file, line, time or throughput counts/,
      "narrow fix and relevant tests":
        /small behavior fix with directly relevant tests is a small batch/,
      "mechanical breadth": /many files in one safe mechanical change need not be a redesign/,
      "necessary repair remains eligible":
        /Necessary tests and small, evidence-based task-needed repairs are not automatically scope expansion/,
      "disproportionate redesign warning":
        /clearly warn about the disproportionate interpretation and its review\/reversal risk/,
      "planning and execution stop":
        /Stop before finalizing that enlarged contract or continuing materially expanded implementation/,
      "correct or split": /Recommend corrected\/minimal scope or independently deliverable tickets/,
      "no automatic execution": /do not automatically declare successors or start work/,
      "exception requires informed override":
        /only after an explicit operator override responding to that warning/,
      "canonical override": /Record the exact approved boundary and override once in plan\.md/,
      "start is not scope consent":
        /Silence, approval of the original narrow request, ordinary ticket creation, a start request or chain declaration is not that override/,
      "execution boundary":
        /warn and stop before material expansion beyond the approved batch boundary/,
      "no coder mandate or gate bypass":
        /no mandatory coder skill read and waives no higher-priority constraints, protected-branch safety, failed guardrails or explicit human gates/,
    };
    for (const [scenario, requirement] of Object.entries(scenarios)) {
      expect(section, scenario).toMatch(requirement);
    }
    expect(deliveryEngineeringSkill).toContain("TRIGGER before engineering task planning");
    for (const routingOnly of [scaffoldAgents, taskSkill, epicSkill, kanbanPrompt]) {
      expect(routingOnly).not.toContain("## Small-batch planning and scope alarms");
    }
    const coderPreread = taskSkill
      .split("## Clean-code preread before implementation")[1]
      ?.split("\n## ")[0];
    expect(coderPreread).not.toContain("delivery-engineering");
    expect(scaffoldOwnership.files).toContainEqual({
      path: ".agents/prompts/guided-create-task.md",
      ownership: "workspace-mutable-seed",
    });
  });

  it("embeds a scaffold-owned, registry-independent delivery-engineering skill", () => {
    expect(deliveryEngineeringSkill).toMatch(/^---\nname: delivery-engineering\ndescription: >/);
    expect(deliveryEngineeringSkill).toContain("flow, feedback, and continual-learning");
    expect(deliveryEngineeringSkill).toMatch(/([*_])The DevOps Handbook\1/);
    expect(deliveryEngineeringSkill).toContain("Gene Kim");
    expect(deliveryEngineeringSkill).toContain("Jez Humble");
    expect(deliveryEngineeringSkill).toContain("Patrick Debois");
    expect(deliveryEngineeringSkill).toContain("John Willis");
    expect(deliveryEngineeringSkill).toContain("## Improve flow and finish work");
    expect(deliveryEngineeringSkill).toContain("## Build quality in and shorten feedback");
    expect(deliveryEngineeringSkill).toContain(
      "## Integrate continuously and grow pipeline confidence",
    );
    expect(deliveryEngineeringSkill).toContain("## Design safe and reversible change");
    expect(deliveryEngineeringSkill).toContain("## Integrate security and supply-chain safety");
    expect(deliveryEngineeringSkill).toContain("## Learn from production and improve daily");
    expect(deliveryEngineeringSkill).toContain("## Forming a new epic");
    expect(deliveryEngineeringSkill).toContain("`clean-code` owns local software structure");
    expect(deliveryEngineeringSkill).not.toMatch(
      /fixed (PR|branch|coverage|WIP) (size|age|target|limit)/i,
    );

    expect(scaffoldOwnership.files).toContainEqual({
      path: ".agents/skills/delivery-engineering/SKILL.md",
      ownership: "scaffold-owned",
    });
    expect(scaffoldPlugins).not.toContain("delivery-engineering");
  });
});
