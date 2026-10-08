import { describe, expect, it } from "vitest";
import control from "../../tools/pivan-harness/tests/fixtures/exact-merge-control-v1.json";
import wire from "../../tools/pivan-harness/tests/fixtures/remote-ci-coverage-v1.json";
import {
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import { updateKanbanPlanningSessionCostContent } from "../features/kanban/model/kanbanMetadataWriter";

function fixture(coverage: unknown, present = true) {
  const metadata = { ...structuredClone(wire.metadata), warnings: [] as string[] };
  const history = metadata.remoteCi.runHistory[0] as Record<string, unknown>;
  if (present) history.coverage = coverage;
  else delete history.coverage;
  return metadata;
}

describe("canonical remote-CI coverage wire parity", () => {
  it.each(wire.valid)("preserves canonical producer witnesses %j", (coverage) => {
    const metadata = fixture(coverage);
    const parsed = parseKanbanJsonContent(JSON.stringify(metadata));
    expect(parsed).toEqual(metadata);
    expect(JSON.parse(stringifyKanbanMetadata(parsed!))).toEqual(metadata);
    const updated = updateKanbanPlanningSessionCostContent({
      existingKanbanContent: JSON.stringify(metadata),
      cost: 1.25,
      timestamp: "2026-10-08T13:00:00Z",
    });
    expect(JSON.parse(updated!)).toEqual({
      ...metadata,
      planningSessionCostUsd: 1.25,
      lastUpdated: "2026-10-08T13:00:00Z",
    });
  });

  it.each(wire.invalid.map((coverage) => ({ coverage })))(
    "rejects malformed witnesses $coverage",
    ({ coverage }) => {
      const metadata = fixture(coverage);
      expect(parseKanbanJsonContent(JSON.stringify(metadata))).toBeNull();
      expect(() =>
        stringifyKanbanMetadata(
          metadata as unknown as Parameters<typeof stringifyKanbanMetadata>[0],
        ),
      ).toThrow(/coverage/);
    },
  );

  it("omits absent coverage and preserves genuine saved warnings and failure history", () => {
    const metadata = fixture(null, false);
    metadata.warnings = ["genuine saved diagnostic"];
    const parsed = parseKanbanJsonContent(JSON.stringify(metadata));
    expect(JSON.parse(stringifyKanbanMetadata(parsed!))).toEqual(metadata);
    expect(parsed?.remoteCi?.runHistory[0]).not.toHaveProperty("coverage");
    expect(parsed?.remoteCi?.runHistory[0].conclusion).toBe("failure");
  });

  it("preserves adjacent merge delegation/error and scheduler controls during an ordinary cost update", () => {
    const metadata = fixture(wire.valid[1]);
    Object.assign(metadata.remoteCi.runHistory[0], {
      mergeDelegation: control,
      mergeError: "retained failed merge observation",
    });
    const updated = updateKanbanPlanningSessionCostContent({
      existingKanbanContent: JSON.stringify(metadata),
      cost: 3,
      timestamp: "2026-10-08T13:00:00Z",
    });
    expect(JSON.parse(updated!)).toEqual({
      ...metadata,
      planningSessionCostUsd: 3,
      lastUpdated: "2026-10-08T13:00:00Z",
    });
  });

  it.each(["top", "history"])("retains strict unknown %s field rejection", (level) => {
    const metadata = fixture(wire.valid[0]);
    const target: Record<string, unknown> =
      level === "top" ? metadata : metadata.remoteCi.runHistory[0];
    target.unexpected = true;
    expect(parseKanbanJsonContent(JSON.stringify(metadata))).toBeNull();
    expect(() =>
      stringifyKanbanMetadata(metadata as unknown as Parameters<typeof stringifyKanbanMetadata>[0]),
    ).toThrow(/unexpected/);
  });
});
