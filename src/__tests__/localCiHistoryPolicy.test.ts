import { describe, expect, it } from "vitest";
import { classifyLocalHarnessCheck } from "../lib/localCiHistoryPolicy";
import type { WorkspaceCiMonitorRecord } from "../types";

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
  it("classifies bounded active Kanban warning-only metadata as recoverable", () => {
    const classification = classifyLocalHarnessCheck(
      localHarnessRecord(
        "WARN: /workspace/epics/E0007/T588/v1/kanban.json: local-check active repositories[0].pullRequests[0].ci contains warning-only structured CI metadata; terminal validation remains strict",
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
        "ERROR: /workspace/epics/E0007/T588/v1/kanban.json: repositories[0] schema drift: missing=[], extra=['arbitraryStateBlob']",
      ),
    );

    expect(classification).toMatchObject({
      id: "actionable-failure",
      actionable: true,
    });
  });
});
