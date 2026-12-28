export type SessionCostType =
  | "planning"
  | "implementation"
  | "review"
  | "followUp"
  | "friction"
  | "epicAssistant"
  | "duty"
  | "other";

export type SessionCostDay = {
  date: string;
  type: SessionCostType;
  knownCostUsd: number | null;
  incomplete: boolean;
};

export type SessionCostSnapshot = {
  revision: number;
  days: SessionCostDay[];
  updating: boolean;
  filesLeft: number;
  completeFrom: string | null;
  failedFiles: number;
  error: string | null;
};
