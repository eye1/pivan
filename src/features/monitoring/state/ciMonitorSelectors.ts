import type { RootState } from "../../../store/store";

export const selectCiMonitorRecordsByTaskPath = (state: RootState) =>
  state.ciMonitor.recordsByTaskPath;

export const selectWorkspaceCiMonitorRecord = (state: RootState) => state.ciMonitor.workspaceHealth;
