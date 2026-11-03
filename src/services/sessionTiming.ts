import { invoke } from "@tauri-apps/api/core";
import type { PiTimingPhase } from "../shared/piSessionTiming";

export interface SavedSessionTiming {
  lease: string;
  revision: number;
  totals: Record<PiTimingPhase, number> | null;
}
export const readSessionTiming = (sessionId: string, sessionPath: string) =>
  invoke<SavedSessionTiming>("read_session_timing", { sessionId, sessionPath });
export const writeSessionTiming = (
  sessionId: string,
  sessionPath: string,
  snapshot: Omit<SavedSessionTiming, "totals"> & { totals: Record<PiTimingPhase, number> },
) => invoke<number>("write_session_timing", { sessionId, sessionPath, snapshot });
