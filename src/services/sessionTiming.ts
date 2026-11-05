import { invoke } from "@tauri-apps/api/core";
import type { PiTimingTotals } from "../shared/piSessionTiming";

export interface SavedSessionTiming {
  lease: string;
  revision: number;
  totals: PiTimingTotals | null;
}
export const readSessionTiming = (sessionId: string, sessionPath: string) =>
  invoke<SavedSessionTiming>("read_session_timing", { sessionId, sessionPath });
export const writeSessionTiming = (
  sessionId: string,
  sessionPath: string,
  snapshot: Omit<SavedSessionTiming, "totals"> & { totals: PiTimingTotals },
) => invoke<number>("write_session_timing", { sessionId, sessionPath, snapshot });
