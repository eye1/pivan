import type { PiRpcToolUsePayload } from "../types/piRpc";

export interface PiRpcToolInfo {
  name: string;
  filePath?: string;
}

export type PiRpcToolInfoMap = Map<string, PiRpcToolInfo>;

function getToolFilePath(input: unknown): string | undefined {
  const args = input as Record<string, unknown> | undefined;
  return (args?.file_path as string | undefined) ?? (args?.path as string | undefined);
}

export function rememberToolInfo(
  toolInfoById: PiRpcToolInfoMap,
  payload: Pick<PiRpcToolUsePayload, "id" | "name" | "input">,
): void {
  const filePath = getToolFilePath(payload.input);
  toolInfoById.set(payload.id, { name: payload.name, ...(filePath ? { filePath } : {}) });
}

export function takeToolInfo(
  toolInfoById: PiRpcToolInfoMap,
  toolUseId: string,
): PiRpcToolInfo | undefined {
  const toolInfo = toolInfoById.get(toolUseId);
  toolInfoById.delete(toolUseId);
  return toolInfo;
}
