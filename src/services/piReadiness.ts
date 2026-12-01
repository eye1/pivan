import { invoke } from "./nativeTransport";
import type { PiReadinessReport } from "../shared/onboarding";

export function runPiReadinessCheck() {
  return invoke<PiReadinessReport>("run_pi_readiness_check");
}
