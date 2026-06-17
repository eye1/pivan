import { invoke } from "@tauri-apps/api/core";
import type { PiReadinessReport } from "../types";

export function runPiReadinessCheck() {
  return invoke<PiReadinessReport>("run_pi_readiness_check");
}
