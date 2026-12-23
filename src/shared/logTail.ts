export function hasLogSuffix(path: string): boolean {
  return /\.(?:log|progress|stderr|err)$/i.test(path);
}

export type LogTailSnapshot = {
  state: "ready" | "missing" | "unavailable" | "nontext" | "rejected";
  path: string;
  text: string;
  message: string | null;
  size: number;
  start: number;
  version: string;
  omittedPrefix: boolean;
};
export type LogPreviewView = {
  scrollTop: number;
  scrollLeft: number;
  follow: boolean;
  anchorOffset: number;
  withinLine: number;
};
