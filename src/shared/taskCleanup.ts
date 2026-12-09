export interface CleanupPolicy {
  worktreeSeconds: number;
  disposableScratchSeconds: number;
  evidenceScratchSeconds: number;
  originBranchSeconds: number;
  systemTempSeconds: number;
}
export interface CleanupPreference {
  revision: number;
  policy: CleanupPolicy;
}
export const MAX_CLEANUP_HOURS = 87600;
const DEFAULT_CLEANUP_POLICY: Readonly<CleanupPolicy> = {
  worktreeSeconds: 21600,
  disposableScratchSeconds: 21600,
  evidenceScratchSeconds: 604800,
  originBranchSeconds: 604800,
  systemTempSeconds: 86400,
};
export const CLEANUP_FIELDS = [
  {
    key: "worktreeSeconds",
    label: "Task worktrees",
    defaultHours: DEFAULT_CLEANUP_POLICY.worktreeSeconds / 3600,
  },
  {
    key: "disposableScratchSeconds",
    label: "Disposable scratch",
    defaultHours: DEFAULT_CLEANUP_POLICY.disposableScratchSeconds / 3600,
  },
  {
    key: "evidenceScratchSeconds",
    label: "Evidence and default scratch",
    defaultHours: DEFAULT_CLEANUP_POLICY.evidenceScratchSeconds / 3600,
  },
  {
    key: "originBranchSeconds",
    label: "Origin feature branches",
    defaultHours: DEFAULT_CLEANUP_POLICY.originBranchSeconds / 3600,
  },
  {
    key: "systemTempSeconds",
    label: "System temp folder",
    defaultHours: DEFAULT_CLEANUP_POLICY.systemTempSeconds / 3600,
  },
] as const;

export function validCleanupPolicy(value: unknown): value is CleanupPolicy {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fields = Object.entries(value);
  return (
    fields.length === CLEANUP_FIELDS.length &&
    fields.every(
      ([key, seconds]) =>
        CLEANUP_FIELDS.some((field) => field.key === key) &&
        typeof seconds === "number" &&
        Number.isSafeInteger(seconds) &&
        seconds >= 3600 &&
        seconds <= MAX_CLEANUP_HOURS * 3600 &&
        seconds % 3600 === 0,
    )
  );
}
export function decodeCleanupPreference(value: unknown): CleanupPreference {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    !("revision" in value) ||
    !("policy" in value) ||
    typeof value.revision !== "number" ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0
  ) {
    throw new Error("Invalid native cleanup settings; reload after repairing the configuration.");
  }
  const { policy } = value;
  const decoded =
    policy &&
    typeof policy === "object" &&
    !Array.isArray(policy) &&
    !("systemTempSeconds" in policy)
      ? { ...policy, systemTempSeconds: DEFAULT_CLEANUP_POLICY.systemTempSeconds }
      : policy;
  if (!validCleanupPolicy(decoded)) {
    throw new Error("Invalid native cleanup settings; reload after repairing the configuration.");
  }
  return { revision: value.revision, policy: decoded };
}
