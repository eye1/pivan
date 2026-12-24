import { invoke, listen } from "./nativeTransport";
import type { RemoteCiRunDecision } from "../shared/monitoring";

export const readRemoteCiDecisions = (workspaceRoot: string) =>
  invoke<RemoteCiRunDecision[]>("remote_ci_run_decisions", { workspaceRoot });

export const listenRemoteCiDecisionsChanged = (refresh: () => void) =>
  listen<void>("pivan:remote-ci-decisions-changed", () => refresh());
