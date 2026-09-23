import { describe, expect, it } from "vitest";
import { classifyLocalHarnessCheck } from "../features/monitoring/domain/localCiHistoryPolicy";
import type { WorkspaceCiMonitorRecord } from "../shared/monitoring";

function localHarnessRecord(error: string): WorkspaceCiMonitorRecord {
  return {
    source: "local-harness",
    repository: null,
    branch: "main",
    state: "failed",
    summary: "local harness check failed",
    checkedAt: "2026-07-15T15:30:00Z",
    runId: null,
    runName: null,
    runUrl: null,
    headSha: null,
    failingChecks: [],
    pendingChecks: [],
    error,
  };
}

describe("local CI history policy", () => {
  it("keeps root-layout runtime skew actionable when generated-progress repair text is present", () => {
    const classification = classifyLocalHarnessCheck(
      localHarnessRecord(
        [
          "Local harness checks failed: Harness validation",
          "Repairing generated progress summaries before strict harness validation...",
          "ERROR: /workspace/epics/E0007/INDEX.md: canonical task table not found",
        ].join("\n"),
      ),
    );

    expect(classification).toMatchObject({
      id: "actionable-failure",
      severity: "actionable failure",
      signature: "local-check-root-layout-runtime-skew",
      actionable: true,
    });
  });

  it.each([
    "ERROR: missing vN/checklist for E0007/T0123",
    "ERROR: missing v2/checklist for E0007/T0123",
    "ERROR: could not find vN directory for task",
    "ERROR: target must be a v3 directory",
  ])("classifies root-layout runtime skew signature %s as actionable", (error) => {
    const classification = classifyLocalHarnessCheck(localHarnessRecord(error));

    expect(classification).toMatchObject({
      id: "actionable-failure",
      signature: "local-check-root-layout-runtime-skew",
      actionable: true,
    });
  });

  it("keeps pure generated-progress repair diagnostics recoverable", () => {
    const classification = classifyLocalHarnessCheck(
      localHarnessRecord(
        "generated progress repair completed: fixed generated progress before continuing",
      ),
    );

    expect(classification).toMatchObject({
      id: "repaired-generated-progress",
      severity: "recoverable warning",
      signature: "generated-progress-repaired",
      actionable: false,
    });
  });

  it("classifies bounded active Kanban warning-only metadata as recoverable", () => {
    const classification = classifyLocalHarnessCheck(
      localHarnessRecord(
        "WARN: /workspace/epics/E0007/T0588/kanban.json: local-check active repositories[0].pullRequests[0].ci contains warning-only structured CI metadata; terminal validation remains strict",
      ),
    );

    expect(classification).toMatchObject({
      id: "active-schema-drift-warning",
      severity: "recoverable warning",
      signature: "active-pr-ci-structured-metadata",
      actionable: false,
    });
  });

  it("keeps unrelated schema drift actionable", () => {
    const classification = classifyLocalHarnessCheck(
      localHarnessRecord(
        "ERROR: /workspace/epics/E0007/T0588/kanban.json: repositories[0] schema drift: missing=[], extra=['arbitraryStateBlob']",
      ),
    );

    expect(classification).toMatchObject({
      id: "actionable-failure",
      actionable: true,
    });
  });
});
