import type { FrictionEntry } from "../domain/friction-parser";
import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import type { WorkspacePromptTemplate } from "../../../services/promptTemplates";

export interface CockpitFrictionProposalInput {
  workspaceRoot: string;
  taskPath: string;
  frictionPath: string;
  rawSessionPath: string | null;
  sourceIndex: number;
  entry: FrictionEntry;
}

/** Render the compiled cockpit-friction-proposal asset with a launch-time evidence snapshot. */
export function buildCockpitFrictionProposalPrompt(
  template: WorkspacePromptTemplate,
  input: CockpitFrictionProposalInput,
): string {
  const values = {
    workspaceRoot: input.workspaceRoot,
    taskPath: input.taskPath,
    frictionPath: input.frictionPath,
    sourceIndex: input.sourceIndex,
    entryNumber: input.sourceIndex + 1,
    rawSessionPath: input.rawSessionPath ?? "reference not recorded in source-session metadata",
    entryHeading: input.entry.heading,
    entryBody: input.entry.body,
  };
  const keys = Object.keys(values);
  return renderWorkspacePromptTemplate(template, keys, keys, values);
}
