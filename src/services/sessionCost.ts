import { invoke, listen } from "./nativeTransport";
import type { SessionCostSnapshot } from "../shared/sessionCost";

export function readDailySessionCost() {
  return invoke<SessionCostSnapshot>("read_daily_session_cost");
}

export function subscribeSessionCost(handle: (snapshot: SessionCostSnapshot) => void) {
  return listen<SessionCostSnapshot>("session-cost:changed", (event) => handle(event.payload));
}
