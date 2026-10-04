import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";
import { prepareWorkspaceGuidedCreateTaskPrompt } from "./guidedCreateTaskPromptAssembly";
export { buildGuidedCreateTaskPrompt } from "./guidedCreateTaskPromptAssembly";

export async function buildWorkspaceGuidedCreateTaskPrompt(
  input: Parameters<typeof prepareWorkspaceGuidedCreateTaskPrompt>[0],
): Promise<string> {
  // Sample time and validate/assemble context before native IO, as before.
  const render = prepareWorkspaceGuidedCreateTaskPrompt(input);
  return render(await readWorkspacePromptTemplate("guided-create-task"));
}
