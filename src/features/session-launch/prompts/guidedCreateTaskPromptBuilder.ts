import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";
import {
  buildGuidedCreateTaskPrompt,
  prepareWorkspaceGuidedCreateTaskPrompt,
} from "./guidedCreateTaskPromptAssembly";

export async function prepareGuidedCreateTaskLaunchPrompt(
  input: Parameters<typeof prepareWorkspaceGuidedCreateTaskPrompt>[0],
) {
  // Sample time and validate/assemble context before native IO.
  const snapshot = { ...input, now: input.now ?? new Date() };
  prepareWorkspaceGuidedCreateTaskPrompt(snapshot);
  // Preload tails too: withImages may add images to an initially image-less intake,
  // and must remain synchronous after session startup/staging.
  const [task, imageRetention, autostartHandoff] = await Promise.all([
    readWorkspacePromptTemplate("guided-create-task"),
    readWorkspacePromptTemplate("guided-create-image-retention"),
    readWorkspacePromptTemplate("guided-create-autostart-handoff"),
  ]);
  const assets = { task, imageRetention, autostartHandoff };
  return {
    prompt: buildGuidedCreateTaskPrompt(assets, snapshot),
    withImages: (images: NonNullable<typeof input.intake.images>) =>
      prepareWorkspaceGuidedCreateTaskPrompt({ ...snapshot, intake: { ...input.intake, images } })(
        assets,
      ),
  };
}

export async function buildWorkspaceGuidedCreateTaskPrompt(
  input: Parameters<typeof prepareWorkspaceGuidedCreateTaskPrompt>[0],
): Promise<string> {
  return (await prepareGuidedCreateTaskLaunchPrompt(input)).prompt;
}
