export type LiveLogSnapshot = {
  status: "live" | "missing" | "rejected" | "unavailable";
  path: string;
  text: string;
  omitted: boolean;
  size: number;
  offset: number;
  version: string;
};

/** Lexical defense only; the native descriptor-based boundary remains authority. */
export function eligibleLiveLogPath(workspace: string, path: string): string | null {
  if (!workspace.startsWith("/") || !path.startsWith(`${workspace.replace(/\/$/, "")}/tmp/`))
    return null;
  if (
    Array.from(path).some((char) => char.charCodeAt(0) < 32) ||
    /[\\$`*?{}]/.test(path) ||
    !path.endsWith(".log")
  )
    return null;
  if (path.split("/").includes("..")) return null;
  return path
    .split("/")
    .filter((part, i) => i === 0 || (part !== "." && part !== ""))
    .join("/");
}
