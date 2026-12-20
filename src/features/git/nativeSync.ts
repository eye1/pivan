export function isNativePiGitSyncEnabled(): boolean {
  return (
    !import.meta.env.DEV ||
    ["1", "true", "yes", "on"].includes(
      (import.meta.env.VITE_PIVAN_DEV_NATIVE_GIT_SYNC ?? "").trim().toLowerCase(),
    )
  );
}
