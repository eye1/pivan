import type { PiRpcActivityEntry } from "./piActivity";

export const RESUME_CONTINUE_INPUT = "Continue from where you left off.";

export interface ResumeContinueDecision {
  shouldSend: boolean;
  reason: string;
}

function meaningfulEntry(entry: PiRpcActivityEntry): PiRpcActivityEntry | null {
  if (entry.type === "status") return null;
  if (entry.type === "text" && entry.delta.trim().length === 0) return null;
  if (entry.type === "thinking" && entry.delta.trim().length === 0) return null;
  if (entry.type === "user-input" && entry.text.trim().length === 0) return null;
  return entry;
}

function awaitsOperatorInput(entry: PiRpcActivityEntry): boolean {
  if (entry.type === "text") return true;
  if (entry.type === "question") return true;
  return entry.type === "compact" && entry.originalType === "text";
}

export function deriveResumeContinueDecision(
  entries: readonly PiRpcActivityEntry[],
): ResumeContinueDecision {
  const latestMeaningful = [...entries].reverse().find(meaningfulEntry);
  if (!latestMeaningful) {
    return { shouldSend: true, reason: "no meaningful preserved-session activity was available" };
  }
  if (awaitsOperatorInput(latestMeaningful)) {
    return {
      shouldSend: false,
      reason: `latest meaningful preserved-session activity is ${latestMeaningful.type}, so the session appears to be awaiting operator input`,
    };
  }
  return {
    shouldSend: true,
    reason: `latest meaningful preserved-session activity is ${latestMeaningful.type}, so continuation input is still needed`,
  };
}
