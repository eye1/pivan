import { invoke } from "@tauri-apps/api/core";

export function setToolBoundaryGuardEnabled(enabled: boolean): Promise<void> {
  return invoke<void>("set_tool_boundary_guard_enabled", { enabled });
}
