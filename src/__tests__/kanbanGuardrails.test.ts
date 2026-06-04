import { describe, expect, it } from "vitest";
import {
  buildKanbanGuardrailUpdateFiles,
  validateKanbanGuardrailUpdateRequest,
} from "../lib/kanbanGuardrails";
import { makeTaskSummary } from "./factories";

const task = makeTaskSummary({
  id: "T144",
  slug: "guardrail-capture",
  path: "/ws/epics/E0007/T144-guardrail-capture",
  latestVersion: "v1",
});

const trace = "← [checklist](checklist.md)\n\n# Trace — Demo\n";

describe("kanban guardrail update", () => {
  it("upserts richer guardrail metadata while preserving checkbox bullets", () => {
    const existingKanban = `# Kanban

## Mode

**Last updated:** 2026-06-04 10:00

## Guardrails

- [ ] Smoke passed
- [x] Tests passed
`;

    const built = buildKanbanGuardrailUpdateFiles({
      task,
      metadata: null,
      existingKanbanContent: existingKanban,
      existingTraceContent: trace,
      timestamp: "2026-06-04 14:00",
      request: {
        label: "Smoke passed",
        status: "failed",
        group: "Smoke",
        evidence: "trace 14:00",
        reason: "Detail rail stayed open",
        command: "scripts/dev_bridge.sh click-selector .details",
      },
    });

    expect(built.kanbanContent).toContain("**Last updated:** 2026-06-04 14:00");
    expect(built.kanbanContent).toContain(
      "- [ ] Smoke passed — status: failed; group: Smoke; evidence: trace 14:00; reason: Detail rail stayed open; command: scripts/dev_bridge.sh click-selector .details",
    );
    expect(built.kanbanContent).toContain("- [x] Tests passed");
    expect(built.traceContent).toContain(
      "### 2026-06-04 14:00 — Kanban guardrail: Smoke passed → failed",
    );
    expect(built.traceContent).toContain("use the transition modal to create structured pushback");
  });

  it("requires reasons for skipped guardrails and evidence for failed guardrails", () => {
    expect(validateKanbanGuardrailUpdateRequest({ label: "Smoke", status: "skipped" })).toContain(
      "Enter a reason for skipped or not-required guardrails.",
    );
    expect(validateKanbanGuardrailUpdateRequest({ label: "Smoke", status: "failed" })).toContain(
      "Enter evidence for passed or failed guardrails.",
    );
  });
});
