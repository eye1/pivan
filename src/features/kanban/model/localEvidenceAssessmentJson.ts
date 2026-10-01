import type { LocalEvidenceAssessment } from "../../../shared/kanban";

/** Decode a helper projection, not a second evidence verdict implementation. */
export function localEvidenceAssessment(value: unknown): LocalEvidenceAssessment | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid local evidence assessment.");
  const result = value as LocalEvidenceAssessment;
  if (
    result.version !== 1 ||
    typeof result.blocked !== "boolean" ||
    typeof result.summary !== "string" ||
    !Array.isArray(result.purposes) ||
    !Array.isArray(result.reasons) ||
    result.reasons.some((r) => typeof r.code !== "string" || typeof r.message !== "string") ||
    result.purposes.some(
      (r) =>
        typeof r.repository !== "string" ||
        typeof r.kind !== "string" ||
        typeof r.status !== "string" ||
        typeof r.code !== "string",
    )
  )
    throw new Error("Invalid local evidence assessment result.");
  return result;
}
