import { describe, expect, it } from "vitest";
import {
  evaluateDispatcherEligibility,
  type KanbanEligibilityInput,
} from "../features/kanban/domain/index";
import { deriveSingleCardDispatcherEligibility } from "../features/kanban/index";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";

const valid: KanbanEligibilityInput = {
  taskCreationState: "finalized",
  statusText: "🟡 Not started",
  kanban: {
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    currentLane: "Intake",
    guardrails: [],
  },
};
const allowed = { eligible: true, reasons: [] };

describe("pure Kanban eligibility contract", () => {
  it("preserves every reason and its order without changing its input", () => {
    const input: KanbanEligibilityInput = {
      taskCreationState: "creating",
      statusText: "🔴 Blocked",
      kanban: {
        modeType: "Monitor",
        autonomyLevel: "A0",
        currentLane: "Integrate",
        guardrails: [{ status: "failed", checked: true }],
        scheduler: { runState: "failed", attempt: 3 },
      },
    };
    const before = structuredClone(input);
    expect(evaluateDispatcherEligibility(input, true)).toEqual({
      eligible: false,
      reasons: [
        "Task creation is not finalized; wait for full ticket expansion before starting it.",
        "Task lifecycle status is not dispatchable: 🔴 Blocked.",
        "Workflow mode must be Dispatcher-managed.",
        "Integrate lane remains operator-only.",
        "Autonomy level must be A1 or higher.",
        "A failed or needs-operator guardrail blocks dispatch.",
        "Circuit breaker: 3 failed/no-progress dispatcher attempts require operator review.",
      ],
    });
    expect(input).toEqual(before);
  });

  it.each([undefined, null, "finalized", "legacy"])(
    "retains missing/legacy creation state %s",
    (state) => {
      expect(evaluateDispatcherEligibility({ taskCreationState: state })).toEqual(allowed);
    },
  );
  it.each(["creating", "finalized", null] as const)(
    "independently refuses proposal dispatch with creation state %s",
    (taskCreationState) => {
      const input = { ...valid, statusText: "🔵 Proposed", taskCreationState };
      const before = structuredClone(input);
      expect(evaluateDispatcherEligibility(input).eligible).toBe(false);
      expect(evaluateDispatcherEligibility(input).reasons).toContain(
        "Task proposal is awaiting operator approval/finalization before it can be started.",
      );
      expect(
        deriveSingleCardDispatcherEligibility(
          makeTaskSummary({
            ...input,
            progressPercent: 100,
            kanban: makeKanbanMetadata({
              modeType: "Dispatcher-managed",
              autonomyLevel: "A3",
              currentLane: "Coding",
            }),
          }),
        ).eligible,
      ).toBe(false);
      expect(input).toEqual(before);
    },
  );

  it.each(["✅ Done", "❌ Cancelled"])("rejects lifecycle %s", (statusText) => {
    expect(evaluateDispatcherEligibility({ statusText })).toEqual({
      eligible: false,
      reasons: [`Task lifecycle status is not dispatchable: ${statusText}.`],
    });
  });
  it.each(["queued", "preflight", "starting", "running", "pausing", "stopping", "handoff-writing"])(
    "rejects active run %s with normalized legacy whitespace",
    (runState) => {
      expect(
        evaluateDispatcherEligibility({
          ...valid,
          kanban: {
            ...valid.kanban!,
            scheduler: { runState: ` \n${runState}\t`, runId: "anchor" },
          },
        }),
      ).toEqual({ eligible: false, reasons: ["Workflow run anchor is already active."] });
    },
  );
  it.each(["blocked", "needs-operator"])("rejects operator run %s", (runState) => {
    expect(
      evaluateDispatcherEligibility(
        {
          ...valid,
          kanban: { ...valid.kanban!, scheduler: { runState } },
        },
        true,
      ),
    ).toEqual({ eligible: false, reasons: ["Workflow run unknown needs operator review."] });
  });
  it.each(["failed", "timeout", "cancelled"])("preserves circuit boundary for %s", (runState) => {
    for (const attempt of [0, 2, 3, 4]) {
      expect(
        evaluateDispatcherEligibility(
          {
            ...valid,
            kanban: { ...valid.kanban!, scheduler: { runState, attempt } },
          },
          true,
        ).eligible,
      ).toBe(attempt < 3);
    }
  });
  it("preserves missing fields, permissive legacy values and guardrail fallback", () => {
    expect(evaluateDispatcherEligibility({ kanban: null })).toEqual(allowed);
    expect(evaluateDispatcherEligibility({ kanban: { guardrails: [] } })).toEqual({
      eligible: false,
      reasons: [
        "Workflow mode must be Dispatcher-managed.",
        "Autonomy level must be A1 or higher.",
      ],
    });
    expect(
      evaluateDispatcherEligibility({
        ...valid,
        kanban: {
          ...valid.kanban!,
          autonomyLevel: "legacy a10",
          scheduler: { runState: "unknown", attempt: 99 },
          guardrails: [{ checked: false }, { checked: true }, { status: "passed" }],
        },
      }),
    ).toEqual(allowed);
    expect(
      evaluateDispatcherEligibility({
        ...valid,
        kanban: {
          ...valid.kanban!,
          currentLane: "Done",
          guardrails: [{ checked: true, status: "needs-operator" }],
        },
      }).reasons,
    ).toEqual(["Done lane remains operator-only."]);
  });
  it.each(["failed", "timeout", "blocked", "needs-operator"])(
    "explicit work survives %s without changing observations",
    (runState) => {
      const input = {
        ...valid,
        statusText: "🔴 Blocked",
        kanban: {
          ...valid.kanban!,
          currentLane: "Integrate",
          guardrails: [{ status: "failed" }],
          scheduler: { runState, attempt: 99 },
        },
      };
      const before = structuredClone(input);
      expect(evaluateDispatcherEligibility(input)).toEqual(allowed);
      expect(evaluateDispatcherEligibility(input, true).eligible).toBe(false);
      expect(input).toEqual(before);
    },
  );
  it.each(["stopRequested", "pauseRequested"] as const)(
    "preserves %s for explicit and automatic work",
    (control) => {
      const input = { ...valid, kanban: { ...valid.kanban!, scheduler: { [control]: true } } };
      expect(evaluateDispatcherEligibility(input).eligible).toBe(false);
      expect(evaluateDispatcherEligibility(input, true).eligible).toBe(false);
    },
  );
  it("projects the existing DTO without leaking extra authority or changing decisions", () => {
    const task = makeTaskSummary({
      taskCreationState: "finalized",
      kanban: makeKanbanMetadata({ scheduler: null }),
    });
    expect(deriveSingleCardDispatcherEligibility(task)).toEqual(
      evaluateDispatcherEligibility(task),
    );
    expect(deriveSingleCardDispatcherEligibility({ ...task, kanban: null })).toEqual(allowed);
  });
});
