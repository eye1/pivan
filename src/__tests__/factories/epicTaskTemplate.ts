import { readFileSync } from "node:fs";
import type { EpicTaskTemplate } from "../../features/session-launch/domain/epicTaskTemplates";

// Exact workspace pilot retained as a source regression fixture, not a scaffold default.
const pilot = readFileSync("src/__tests__/fixtures/full-release.md", "utf8");
export function makeReleaseTemplate(
  workspaceRoot = "/workspace",
  epicId = "E0005",
): EpicTaskTemplate {
  return {
    id: `epic:${epicId}:full-release`,
    workspaceRoot,
    epicId,
    name: "Full release of Pivan",
    description:
      "Form a full-release task using the current Pivan release runbook and epic policy.",
    relativePath: `epics/${epicId}-pivan/task-templates/full-release.md`,
    guidance: pilot.split("---\n").slice(2).join("---\n").trim(),
  };
}
