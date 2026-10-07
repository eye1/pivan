import { isReadEquivalentTool } from "../../../shared/pi";

/** Preserve existing input-path precedence and exact bytes; never resolve or probe files. */
export function filePathFromToolInput(input: Record<string, unknown> | null | undefined): string {
  const path = input?.file_path ?? input?.path;
  return typeof path === "string" ? path : "";
}

export function isSuccessfulReadFile(
  toolName: string | undefined,
  isError: boolean,
  filePath: unknown,
): filePath is string {
  return (
    isReadEquivalentTool(toolName) &&
    !isError &&
    typeof filePath === "string" &&
    filePath.length > 0
  );
}
