import type {
  LocalCheckDefinition,
  LocalCheckObservation,
  LocalValidation,
} from "../../../shared/kanban";

function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${path} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], path: string) {
  const expected = new Set(keys);
  const missing = keys.filter((key) => !(key in value));
  const extra = Object.keys(value).filter((key) => !expected.has(key));
  if (missing.length || extra.length) {
    throw new Error(
      `${path} schema mismatch (missing: ${missing.join(", ") || "none"}; extra: ${extra.join(", ") || "none"}).`,
    );
  }
}

const digest = (value: unknown, size: number) =>
  typeof value === "string" && new RegExp(`^[a-fA-F0-9]{${size}}$`).test(value);

function localCheckDefinition(raw: unknown, ids: Set<string>): LocalCheckDefinition {
  const requirement = record(raw, "check definition");
  exactKeys(requirement, ["id", "kind", "repository", "argv"], "check definition");
  if (
    typeof requirement.id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(requirement.id) ||
    ids.has(requirement.id) ||
    typeof requirement.repository !== "string" ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(requirement.repository) ||
    !["focused", "final-validation", "smoke"].includes(String(requirement.kind)) ||
    !Array.isArray(requirement.argv) ||
    !requirement.argv.length ||
    requirement.argv.length > 64 ||
    requirement.argv.some(
      (arg: unknown) =>
        typeof arg !== "string" || !arg || arg.length > 4096 || arg.includes("\u0000"),
    )
  )
    throw new Error("Invalid or duplicate local check definition.");
  ids.add(requirement.id);
  return {
    id: requirement.id,
    kind: requirement.kind as LocalCheckDefinition["kind"],
    repository: requirement.repository,
    argv: requirement.argv as string[],
  };
}

function localCheckObservation(
  raw: unknown,
  ids: Set<string>,
  legacyFailure: unknown,
  version: 1 | 2,
): LocalCheckObservation {
  const observation = record(raw, "check observation");
  exactKeys(
    observation,
    [
      "requestId",
      "requirementId",
      "taskPath",
      "runId",
      "rpcSessionId",
      "sessionPath",
      "worktree",
      "revision",
      "logPath",
      "observedAt",
      "failureGeneration",
      "outcome",
      "provenance",
      "supersedesLegacy",
      ...(version === 2 ? ["sequence", "logDigest", "executionId", "environment"] : []),
    ],
    "check observation",
  );
  if (
    !digest(observation.requestId, 64) ||
    !digest(observation.revision, 40) ||
    !ids.has(String(observation.requirementId)) ||
    !Number.isSafeInteger(observation.failureGeneration) ||
    Number(observation.failureGeneration) < 0 ||
    !["incomplete", "failed", "passed"].includes(String(observation.outcome)) ||
    !(
      version === 2
        ? ["native-execution", "helper-execution", "worker-report"]
        : ["native-execution", "worker-report"]
    ).includes(String(observation.provenance)) ||
    (version === 2 &&
      (!Number.isSafeInteger(observation.sequence) ||
        Number(observation.sequence) < 1 ||
        !digest(observation.logDigest, 64) ||
        !digest(observation.executionId, 64))) ||
    (observation.supersedesLegacy !== null && observation.supersedesLegacy !== legacyFailure) ||
    typeof observation.observedAt !== "string" ||
    !Number.isFinite(Date.parse(observation.observedAt))
  )
    throw new Error("Invalid local check observation.");
  for (const key of ["taskPath", "runId", "rpcSessionId", "sessionPath", "worktree", "logPath"]) {
    const value = observation[key];
    if (typeof value !== "string" || !value || value.length > 4096 || value.includes("\u0000"))
      throw new Error("Invalid local check provenance binding.");
  }
  if (version === 2) {
    const environment = record(observation.environment, "known validation environment");
    if (
      Object.values(environment).some(
        (v) => typeof v !== "string" || v.length > 4096 || v.includes("\u0000"),
      )
    )
      throw new Error("Invalid known validation environment.");
  }
  return observation as LocalCheckObservation;
}

function localValidationExceptions(
  raw: unknown,
  requirements: LocalCheckDefinition[],
  observations: LocalCheckObservation[],
): LocalValidation["exceptions"] {
  const exceptions = (raw ?? []) as unknown;
  if (!Array.isArray(exceptions) || exceptions.length > 64)
    throw new Error("Invalid local validation exceptions.");
  const parsed = exceptions.map((rawException) => {
    const exception = record(rawException, "local validation exception");
    exactKeys(
      exception,
      [
        "version",
        "id",
        "kind",
        "repository",
        "requirementId",
        "revision",
        "reason",
        "failedObservation",
        "operatorApproval",
        "supportingEvidence",
        "allowedScopes",
      ],
      "local validation exception",
    );
    const approval = record(exception.operatorApproval, "local validation exception approval");
    exactKeys(approval, ["source", "summary", "recordedAt"], "local validation exception approval");
    const evidence = exception.supportingEvidence;
    const scopes = exception.allowedScopes;
    if (
      exception.version !== 1 ||
      exception.kind !== "operator-approved-final-validation-exception" ||
      typeof exception.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(exception.id) ||
      typeof exception.repository !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(exception.repository) ||
      typeof exception.requirementId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(exception.requirementId) ||
      !digest(exception.revision, 40) ||
      exception.reason !== "deterministic-validation-environment-failure" ||
      !digest(exception.failedObservation, 64) ||
      !["operator-message", "task-state", "trace", "kanban"].includes(String(approval.source)) ||
      typeof approval.summary !== "string" ||
      !approval.summary ||
      approval.summary.length > 4096 ||
      typeof approval.recordedAt !== "string" ||
      !Number.isFinite(Date.parse(approval.recordedAt)) ||
      !Array.isArray(evidence) ||
      !evidence.length ||
      evidence.length > 16 ||
      !Array.isArray(scopes) ||
      !scopes.length ||
      scopes.length > 2 ||
      new Set(scopes).size !== scopes.length ||
      scopes.some((scope) => !["publication", "merge-close"].includes(String(scope)))
    )
      throw new Error("Invalid local validation exception.");
    const parsedEvidence = evidence.map((rawEvidence) => {
      const item = record(rawEvidence, "local validation exception evidence");
      exactKeys(item, ["kind", "path", "summary"], "local validation exception evidence");
      if (
        !["focused-repeat", "diagnostic-log", "tool-selection-proof"].includes(String(item.kind)) ||
        typeof item.path !== "string" ||
        !item.path ||
        item.path.length > 4096 ||
        typeof item.summary !== "string" ||
        !item.summary ||
        item.summary.length > 4096
      )
        throw new Error("Invalid local validation exception evidence.");
      return item as {
        kind: "focused-repeat" | "diagnostic-log" | "tool-selection-proof";
        path: string;
        summary: string;
      };
    });
    const requirement = requirements.find((item) => item.id === exception.requirementId);
    if (
      !requirement ||
      requirement.kind !== "final-validation" ||
      requirement.repository !== exception.repository ||
      !observations.some(
        (item) =>
          item.requestId === exception.failedObservation &&
          item.requirementId === exception.requirementId &&
          item.revision === exception.revision &&
          item.outcome !== "passed",
      )
    )
      throw new Error("Validation exception must cite a failed final observation.");
    return {
      version: 1 as const,
      id: exception.id as string,
      kind: "operator-approved-final-validation-exception" as const,
      repository: exception.repository as string,
      requirementId: exception.requirementId as string,
      revision: exception.revision as string,
      reason: "deterministic-validation-environment-failure" as const,
      failedObservation: exception.failedObservation as string,
      operatorApproval: {
        source: approval.source as "operator-message" | "task-state" | "trace" | "kanban",
        summary: approval.summary as string,
        recordedAt: approval.recordedAt as string,
      },
      supportingEvidence: parsedEvidence,
      allowedScopes: scopes as Array<"publication" | "merge-close">,
    };
  });
  return parsed.length ? parsed : undefined;
}

export function localValidation(value: unknown, retained = false): LocalValidation {
  const journal = record(value, "localValidation");
  exactKeys(
    journal,
    [
      "version",
      "legacyFailure",
      "requirements",
      "observations",
      ...(journal.exceptions === undefined ? [] : ["exceptions"]),
      ...(journal.version === 2 && journal.legacyJournal !== undefined ? ["legacyJournal"] : []),
    ],
    "localValidation",
  );
  if (
    (journal.version !== 1 && journal.version !== 2) ||
    (retained && journal.version !== 1) ||
    (journal.legacyFailure !== null && !digest(journal.legacyFailure, 64)) ||
    !Array.isArray(journal.requirements) ||
    journal.requirements.length > 64 ||
    !Array.isArray(journal.observations) ||
    journal.observations.length > 1024
  )
    throw new Error("Invalid or unsupported local validation journal.");
  const ids = new Set<string>();
  const requirements = journal.requirements.map((raw) => localCheckDefinition(raw, ids));
  const observations = journal.observations.map((raw) =>
    localCheckObservation(raw, ids, journal.legacyFailure, journal.version as 1 | 2),
  );
  if (
    journal.version === 2 &&
    (observations.some((o, i) => o.sequence !== i + 1) ||
      new Set(observations.map((o) => o.requestId)).size !== observations.length)
  )
    throw new Error("Invalid durable evidence sequence or duplicate id.");
  const exceptions = localValidationExceptions(journal.exceptions, requirements, observations);
  return {
    version: journal.version as 1 | 2,
    legacyFailure: journal.legacyFailure as string | null,
    requirements,
    observations,
    ...(exceptions ? { exceptions } : {}),
    ...(journal.legacyJournal === undefined
      ? {}
      : { legacyJournal: localValidation(journal.legacyJournal, true) }),
  };
}
