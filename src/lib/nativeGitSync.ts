type NativeGitSyncEnv = {
  DEV?: boolean;
  VITE_REPOHUB_DEV_NATIVE_GIT_SYNC?: string;
};

const TRUTHY_OPT_IN_VALUES = new Set(["1", "true", "yes", "on"]);

function normalizeOptInValue(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function isDevNativeGitSyncOptInEnabled(value: string | undefined): boolean {
  return TRUTHY_OPT_IN_VALUES.has(normalizeOptInValue(value));
}

function isNativePiGitSyncEnabledForEnv(env: NativeGitSyncEnv): boolean {
  if (!env.DEV) return true;
  return isDevNativeGitSyncOptInEnabled(env.VITE_REPOHUB_DEV_NATIVE_GIT_SYNC);
}

export function isNativePiGitSyncEnabled(): boolean {
  return isNativePiGitSyncEnabledForEnv(import.meta.env);
}
