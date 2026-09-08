export type GitPreview =
  | {
      kind: "image";
      source: "working-tree" | "head";
      mime: string;
      data: string;
    }
  | {
      kind: "fallback";
      reason: "unsupported" | "too-large" | "missing" | "unreadable" | "invalid";
      message: string;
    };
