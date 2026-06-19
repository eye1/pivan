import type { RootState } from "../store";

export const selectCiMonitorRecordsByTaskPath = (state: RootState) =>
  state.ciMonitor.recordsByTaskPath;
