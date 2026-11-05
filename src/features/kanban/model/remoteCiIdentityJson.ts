import type {
  KanbanRemoteCiCoverage,
  KanbanRemoteCiEnrollmentIdentity,
  KanbanRemoteCiRepository,
  KanbanRemoteCiWorkflow,
} from "../../../shared/kanban";
import { parseImplementationTimestamp } from "./kanbanImplementationTimestamp";

// Reuse the enclosing codec's existing wire primitives without a reverse import
// into kanbanJson. This module owns original identity and retained coverage wire values.
type IdentityReaders = {
  repository: (value: unknown, path: string) => KanbanRemoteCiRepository;
  workflow: (value: unknown, path: string) => KanbanRemoteCiWorkflow;
  strings: (value: unknown, path: string) => string[];
};

export function parseRemoteCiEnrollmentIdentity(
  value: unknown,
  path: string,
  readers: IdentityReaders,
  effective?: Record<string, unknown>,
): KanbanRemoteCiEnrollmentIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${path} must be an object`);
  const identity = value as Record<string, unknown>;
  if (["version", "repository", "workflow", "requiredChecks"].some((key) => !(key in identity)))
    throw new Error(`${path} is missing original hash inputs`);
  if (identity.version !== 1) throw new Error(`${path}.version must be 1`);
  const repository = readers.repository(identity.repository, `${path}.repository`);
  const workflow = readers.workflow(identity.workflow, `${path}.workflow`);
  const requiredChecks = readers.strings(identity.requiredChecks, `${path}.requiredChecks`);
  if (effective) {
    const currentRepository = readers.repository(
      effective.repository,
      `${path}.effectiveRepository`,
    );
    const currentWorkflow: Record<string, unknown> = {
      ...readers.workflow(effective.workflow, `${path}.effectiveWorkflow`),
    };
    const currentChecks = readers.strings(effective.requiredChecks, `${path}.effectiveChecks`);
    if (
      effective.kind !== "base" ||
      repository.owner !== currentRepository.owner ||
      repository.name !== currentRepository.name ||
      requiredChecks.some((check) => !currentChecks.includes(check)) ||
      Object.entries(workflow).some(
        ([key, entry]) =>
          (["name", "path", "id"].includes(key) ? Boolean(entry) : true) &&
          (!(key in currentWorkflow) || currentWorkflow[key] !== entry),
      )
    )
      throw new Error(`${path} conflicts with effective enrollment`);
  }
  return { ...identity, version: 1, repository, workflow, requiredChecks };
}

// Mechanically relocated retained-coverage codec: its calendar, merge binding
// and primitive validation remain unchanged; this is representation, not proof.
type CoverageReaders = {
  record: (value: unknown, path: string) => Record<string, unknown>;
  requiredKeys: (value: Record<string, unknown>, keys: readonly string[], path: string) => void;
  timestamp: (value: unknown, path: string) => string | null;
  typedString: (value: unknown, path: string) => string;
  strings: (value: unknown, path: string) => string[];
};

function isCoverageCalendarInstant(value: string): boolean {
  // Python's canonical fromisoformat normalizes offset minutes (e.g. +02:60).
  // Validate its bounded total offset without changing the retained wire value
  // or broadening the unrelated implementation-start timestamp contract.
  const offsetMinutes = value.endsWith("Z")
    ? 0
    : Number(value.slice(20, 22)) * 60 + Number(value.slice(23, 25));
  return (
    !value.startsWith("0000-") &&
    offsetMinutes < 24 * 60 &&
    parseImplementationTimestamp(`${value.slice(0, 19)}Z`) !== null
  );
}

export function parseRemoteCiCoverage(
  value: unknown,
  path: string,
  readers: CoverageReaders,
): KanbanRemoteCiCoverage {
  const { record, requiredKeys, timestamp, typedString, strings } = readers;
  const item = record(value, path);
  requiredKeys(
    item,
    [
      "version",
      "requiredSha",
      "createdAt",
      "requiredChecks",
      ...("merge" in item ? ["merge"] : []),
    ],
    path,
  );
  if (item.version !== 1) throw new Error(`${path}.version must be 1.`);
  const createdAt = timestamp(item.createdAt, `${path}.createdAt`);
  if (!createdAt || !isCoverageCalendarInstant(createdAt)) {
    throw new Error(`${path}.createdAt must be a valid calendar instant.`);
  }
  let merge: KanbanRemoteCiCoverage["merge"];
  if ("merge" in item) {
    const mergePath = `${path}.merge`;
    const binding = record(item.merge, mergePath);
    requiredKeys(
      binding,
      ["featureRequestId", "featureSha", "featureBranch", "mergeSha", "prUrl"],
      mergePath,
    );
    const prUrl = typedString(binding.prUrl, `${mergePath}.prUrl`);
    if (!/^https:\/\/github\.com\/[^/\s;,]+\/[^/\s;,]+\/pull\/\d+$/i.test(prUrl)) {
      throw new Error(`${mergePath}.prUrl must be a pull-request URL.`);
    }
    merge = {
      ...binding,
      featureRequestId: typedString(binding.featureRequestId, `${mergePath}.featureRequestId`),
      featureSha: typedString(binding.featureSha, `${mergePath}.featureSha`),
      featureBranch: typedString(binding.featureBranch, `${mergePath}.featureBranch`),
      mergeSha: typedString(binding.mergeSha, `${mergePath}.mergeSha`),
      prUrl,
    };
  }
  return {
    ...item,
    version: 1,
    requiredSha: typedString(item.requiredSha, `${path}.requiredSha`),
    createdAt,
    requiredChecks: strings(item.requiredChecks, `${path}.requiredChecks`),
    ...(merge ? { merge } : {}),
  };
}
