import type { PiRpcToolUsePayload } from "../../../types/piRpc";

export interface PiRpcToolInfo {
  name: string;
  input: unknown;
  filePath?: string;
}

export type PiRpcToolInfoMap = Map<string, PiRpcToolInfo>;

function hasMeaningfulToolName(name: string | undefined): name is string {
  const normalized = name?.trim();
  return Boolean(normalized && normalized !== "tool");
}

function resolveToolInput(input: unknown, existing: PiRpcToolInfo | undefined): unknown {
  if (input === undefined || input === null) return existing?.input;
  if (typeof input === "string" && existing && typeof existing.input !== "string") {
    return existing.input;
  }
  return input;
}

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
  payload: Pick<PiRpcToolUsePayload, "id" | "name" | "input" | "filePath">,
): void {
  const filePath = getToolFilePath(payload.input);
  const existing = toolInfoById.get(payload.id);
  // Output updates may repeat raw arguments after the native final tool-use.
  // Preserve its origin-bound path when those arguments have not changed.
  const resolvedFilePath =
    payload.filePath ??
    (filePath === getToolFilePath(existing?.input) ? existing?.filePath : undefined) ??
    filePath ??
    existing?.filePath;
  const resolvedName = hasMeaningfulToolName(payload.name)
    ? payload.name
    : existing?.name || "tool";
  toolInfoById.set(payload.id, {
    name: resolvedName,
    input: resolveToolInput(payload.input, existing),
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
