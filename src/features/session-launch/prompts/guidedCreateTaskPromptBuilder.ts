import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";
import {
  buildGuidedCreateTaskPrompt,
  prepareWorkspaceGuidedCreateTaskPrompt,
} from "./guidedCreateTaskPromptAssembly";

export async function prepareGuidedCreateTaskLaunchPrompt(
  input: Parameters<typeof prepareWorkspaceGuidedCreateTaskPrompt>[0],
) {
  const snapshot = { ...input, now: input.now ?? new Date() };
  const render = prepareWorkspaceGuidedCreateTaskPrompt(snapshot);
  const template = await readWorkspacePromptTemplate("guided-create-task");
  return {
    prompt: render(template),
    withImages: (images: NonNullable<typeof input.intake.images>) =>
      prepareWorkspaceGuidedCreateTaskPrompt({ ...snapshot, intake: { ...input.intake, images } })(
        template,
      ),
  };
}

export async function buildWorkspaceGuidedCreateTaskPrompt(
  input: Parameters<typeof prepareWorkspaceGuidedCreateTaskPrompt>[0],
): Promise<string> {
  // Sample time and validate/assemble context before native IO, as before.
  const snapshot = { ...input, now: input.now ?? new Date() };
  prepareWorkspaceGuidedCreateTaskPrompt(snapshot);
  return buildGuidedCreateTaskPrompt(
    await readWorkspacePromptTemplate("guided-create-task"),
    snapshot,
  );
}
