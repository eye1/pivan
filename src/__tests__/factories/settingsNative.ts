import type { PiConfigSnapshot } from "../../shared/piConfigControls";
import type { AvailableModel } from "../../types/piRpc";

export const settingsModels: AvailableModel[] = [
  { provider: "example", id: "compact", thinkingLevels: ["off", "low"] },
  { provider: "example", id: "reasoning", thinkingLevels: ["off", "high"] },
];

const piConfig: PiConfigSnapshot = {
  settings: {
    compactionEnabled: true,
    retryEnabled: true,
    hideThinking: false,
    enableSkillCommands: true,
    autoResizeImages: true,
    blockImages: false,
  },
};

const settingsReads: Record<string, unknown> = {
  get_claude_code_subscription: { enabled: false, revision: 0, presence: "missing", reason: null },
  get_kanban_auto_continue: { cap: 0, escalationModel: null },
  get_pivan_worktree_root_info: { root: "/fixture/Application Support/worktrees" },
  get_task_cleanup_preferences: {
    revision: 0,
    policy: {
      worktreeSeconds: 21600,
      disposableScratchSeconds: 21600,
      evidenceScratchSeconds: 604800,
      originBranchSeconds: 604800,
      systemTempSeconds: 86400,
    },
  },
  get_web_inspector_status: { available: true, enabled: false, reason: null },
  get_workspace_source_available: false,
  pi_rpc_get_available_models_snapshot: { models: settingsModels },
  pi_rpc_get_settings_snapshot: piConfig,
};

export function fakeSettingsNative(
  handlers: Record<string, (args: Record<string, unknown>) => unknown> = {},
) {
  return async (command: string, args: Record<string, unknown> = {}) => {
    if (Object.prototype.hasOwnProperty.call(handlers, command)) return handlers[command](args);
    if (Object.prototype.hasOwnProperty.call(settingsReads, command)) return settingsReads[command];
    throw new Error(`Unexpected Settings command: ${command}`);
  };
}
