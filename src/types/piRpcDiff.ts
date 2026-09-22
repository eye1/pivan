export type EditSource = "pi-rpc" | "pi-rpc-tool-result-diff";

export type EditHunk = {
  toolCallId?: string;
  toolName?: string;
  path: string;
  beforeStartLine: number | null;
  beforeEndLine: number | null;
  afterStartLine: number | null;
  afterEndLine: number | null;
  oldText: string;
  newText: string;
  matchStatus?: "exact" | "missing" | "ambiguous" | "not-applied" | "write" | string;
};

export type PiRpcDiffPayload = {
  before: string;
  after: string;
  source?: EditSource;
  toolCallId?: string;
  toolName?: string;
  hunks?: EditHunk[];
};
