import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import { branchHealth, branchCiLink } from "../domain/branchHealth";

export const selectRemoteCiMonitorSnapshot = (state: RootState) =>
  state.remoteCiMonitor?.snapshot?.workspaceRoot === state.workspace.summary?.root
    ? state.remoteCiMonitor.snapshot
    : null;

export const selectRemoteCiMonitorInFlight = (state: RootState) =>
  state.remoteCiMonitor?.inFlight ?? false;

export const selectRemoteCiMonitorLastError = (state: RootState) =>
  state.remoteCiMonitor?.lastError ?? null;

export const selectTaskBranchCiResults = createSelector(
  [selectRemoteCiMonitorSnapshot, (_state: RootState, taskPath: string) => taskPath],
  (snapshot, taskPath) =>
    branchHealth(snapshot)
      ?.tasks.filter((task) => task.taskPath === taskPath)
      .map((task) => ({
        ...task,
        runLinks: (() => {
          const outcomes = Object.values(task.result?.outcomes ?? {});
          const workflows = outcomes.filter((outcome) => outcome.scope.startsWith("workflow:"));
          return outcomes.flatMap((outcome) => {
            const url = branchCiLink(outcome.url);
            if (!url) return [];
            const paired =
              outcome.runId !== undefined &&
              outcome.attempt !== undefined &&
              outcomes.some(
                (check) =>
                  check.scope.startsWith("required:") &&
                  check.runId === outcome.runId &&
                  check.attempt === outcome.attempt,
              );
            const identity = outcome.scope.startsWith("workflow:")
              ? workflows.length === 1 && paired
                ? "View workflow run"
                : `Workflow run${outcome.name ? `: ${outcome.name}` : ""}`
              : outcome.scope.startsWith("required:")
                ? (outcome.name ?? "Required check")
                : (outcome.name ?? outcome.scope);
            const label = outcome.state === "passed" ? identity : `${identity} — ${outcome.state}`;
            return [{ url, label }];
          });
        })(),
      })) ?? [],
);
