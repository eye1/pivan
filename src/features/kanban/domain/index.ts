/** Pure public contract; safe for framework-independent consumers. */
export {
  evaluateDispatcherEligibility,
  isActiveDispatcherRun,
  isOperatorGateRun,
} from "./eligibility";
export type { KanbanEligibilityInput, KanbanSchedulerEligibility } from "./eligibility";
