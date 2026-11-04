/** Native/helper contract: complete whole-hour periods, in seconds, max ten years. */
export interface CleanupPolicy {
  worktreeSeconds: number;
  disposableScratchSeconds: number;
  evidenceScratchSeconds: number;
  originBranchSeconds: number;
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
    value.revision < 0 ||
    !validCleanupPolicy(value.policy)
  ) {
    throw new Error("Invalid native cleanup settings; reload after repairing the configuration.");
  }
  return { revision: value.revision, policy: value.policy };
}
