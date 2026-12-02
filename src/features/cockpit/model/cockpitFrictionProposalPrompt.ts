import type { FrictionEntry } from "../domain/friction-parser";
import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import type { BundledPromptTemplate } from "../../../services/promptTemplates";

export interface CockpitFrictionProposalInput {
  workspaceRoot: string;
  taskPath: string;
  frictionPath: string;
  rawSessionPath: string | null;
  sourceIndex: number;
  entry: FrictionEntry;
}

export function buildCockpitFrictionProposalPrompt(
  template: BundledPromptTemplate,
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
  return renderBundledPromptTemplate(template, keys, keys, values);
}
