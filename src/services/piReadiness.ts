import { invoke } from "@tauri-apps/api/core";
import type { PiReadinessReport } from "../shared/onboarding";

export function runPiReadinessCheck() {
  return invoke<PiReadinessReport>("run_pi_readiness_check");
}
