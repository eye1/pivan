import type { PiRpcToolUsePayload } from "../types/piRpc";

export interface PiRpcToolInfo {
  name: string;
  input: unknown;
  filePath?: string;
}

export type PiRpcToolInfoMap = Map<string, PiRpcToolInfo>;

function getToolFilePath(input: unknown): string | undefined {
  let args: Record<string, unknown> | undefined;
  if (typeof input === "string") {
    try {
      const parsed = JSON.parse(input) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>;
      }
    } catch {
      return undefined;
    }
  } else if (input && typeof input === "object" && !Array.isArray(input)) {
    args = input as Record<string, unknown>;
  }
  const path = args?.file_path ?? args?.path;
  return typeof path === "string" && path.trim() ? path : undefined;
}

export function rememberToolInfo(
  toolInfoById: PiRpcToolInfoMap,
  payload: Pick<PiRpcToolUsePayload, "id" | "name" | "input">,
): void {
  const filePath = getToolFilePath(payload.input);
  const existing = toolInfoById.get(payload.id);
  const resolvedFilePath = filePath ?? existing?.filePath;
  toolInfoById.set(payload.id, {
    name: payload.name || existing?.name || "tool",
    input:
      typeof payload.input === "string" && existing && typeof existing.input !== "string"
        ? existing.input
        : payload.input,
    ...(resolvedFilePath ? { filePath: resolvedFilePath } : {}),
  });
}

export function takeToolInfo(
  toolInfoById: PiRpcToolInfoMap,
  toolUseId: string,
): PiRpcToolInfo | undefined {
  const toolInfo = toolInfoById.get(toolUseId);
  toolInfoById.delete(toolUseId);
  return toolInfo;
}
