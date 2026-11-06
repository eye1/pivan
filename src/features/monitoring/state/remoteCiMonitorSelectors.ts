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
        runLinks: Object.values(task.result?.outcomes ?? {}).flatMap((outcome) => {
          const url = branchCiLink(outcome.url);
          return url ? [{ url, label: outcome.name ?? outcome.scope }] : [];
        }),
      })) ?? [],
);
