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
  model: string | null;
  epicId: string | null;
  knownCostUsd: number | null;
  incomplete: boolean;
};

export type SessionCostSnapshot = {
  revision: number;
  days: SessionCostDay[];
  updating: boolean;
  completeFrom: string | null;
  readingModels: boolean;
  failedFiles: number;
  error: string | null;
};
