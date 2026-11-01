import { invoke } from "@tauri-apps/api/core";

export function setToolBoundaryGuardEnabled(sessionId: string, enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_tool_boundary_guard_enabled", { sessionId, enabled });
}

export function getToolBoundaryGuardEnabled(sessionId: string): Promise<boolean> {
  return invoke<boolean>("get_tool_boundary_guard_enabled", { sessionId });
}
