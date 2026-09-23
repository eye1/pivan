import type { RootState } from "../../../store/store";

export const selectRemoteCiMonitorSnapshot = (state: RootState) =>
  state.remoteCiMonitor?.snapshot ?? null;

export const selectRemoteCiMonitorInFlight = (state: RootState) =>
  state.remoteCiMonitor?.inFlight ?? false;

export const selectRemoteCiMonitorLastError = (state: RootState) =>
  state.remoteCiMonitor?.lastError ?? null;
