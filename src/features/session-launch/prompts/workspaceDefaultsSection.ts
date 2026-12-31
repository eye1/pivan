import { readWorkspaceFile } from "../../../services/workspace";
import { renderPromptLiteralBlock } from "./promptLiteralBlock";

export const WORKSPACE_DEFAULTS_INLINE_LIMIT = 12_000;

export async function buildWorkspaceDefaultsSection(
  workspaceRoot: string | null | undefined,
): Promise<string> {
  const path = `${workspaceRoot || "<workspace root>"}/coordinator-defaults.md`;
  return `## Workspace defaults\n\n${await defaultsBody(path, Boolean(workspaceRoot))}`;
}

async function defaultsBody(path: string, readable: boolean): Promise<string> {
  const unread = `No workspace defaults could be read at \`${path}\`.`;
  if (!readable) return unread;
  let content: string;
  try {
    content = await readWorkspaceFile(path);
  } catch {
    return unread;
  }
  if (content.length > WORKSPACE_DEFAULTS_INLINE_LIMIT) {
    return `\`${path}\` is ${content.length} characters, too long to include here. Read it before you start.`;
  }
  return `The operator's choices, from \`${path}\`. Read the file again after it changes or when this text has left your context.\n\n${renderPromptLiteralBlock(content.trimEnd())}`;
}
