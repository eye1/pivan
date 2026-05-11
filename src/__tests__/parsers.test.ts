import { describe, it, expect } from "vitest";
import {
  parseChecklistItems,
  parseChecklistDocument,
  parseChecklistSectionItems,
  prioritizeIncompleteItems,
  isChecklistItemComplete,
  summarizeChecklistItems,
  parseTraceDocument,
  isDoneTask,
  isActiveTask,
  isTodoTask,
  compactStatus,
  statusToneClass,
  isPhaseHeading,
  isSectionBodyComplete,
  sortPhaseHeadingSections,
} from "../parsers";
import { makeTaskSummary } from "./factories";

// ---------------------------------------------------------------------------
// parseChecklistItems
// ---------------------------------------------------------------------------

describe("parseChecklistItems", () => {
  it("parses checked and unchecked items", () => {
    const items = parseChecklistItems("- [x] Done\n- [ ] Todo");
    expect(items).toHaveLength(2);
    expect(items[0]!.checked).toBe(true);
    expect(items[0]!.text).toBe("Done");
    expect(items[1]!.checked).toBe(false);
    expect(items[1]!.text).toBe("Todo");
  });

  it("assigns sourceIndex based on original position", () => {
    const items = parseChecklistItems("- [x] Phase 1\n- [ ] Phase 2\n- [x] Phase 3");
    expect(items[0]!.sourceIndex).toBe(0);
    expect(items[1]!.sourceIndex).toBe(1);
    expect(items[2]!.sourceIndex).toBe(2);
  });

  it("sourceIndex survives reordering by prioritizeIncompleteItems", () => {
    // Phase 1 done, Phase 2 incomplete, Phase 3 done
    // After reorder: Phase 2 (incomplete) first, then Phase 1, Phase 3
    const items = parseChecklistItems("- [x] Phase 1\n- [ ] Phase 2\n- [x] Phase 3");
    const reordered = prioritizeIncompleteItems(items);
    expect(reordered[0]!.text).toBe("Phase 2");
    expect(reordered[0]!.sourceIndex).toBe(1); // still original index 1
    expect(reordered[1]!.sourceIndex).toBe(0); // Phase 1 still index 0
    expect(reordered[2]!.sourceIndex).toBe(2); // Phase 3 still index 2
  });

  it("parses nested children", () => {
    const items = parseChecklistItems("- [ ] Parent\n  - [x] Child");
    expect(items).toHaveLength(1);
    expect(items[0]!.children).toHaveLength(1);
    expect(items[0]!.children[0]!.checked).toBe(true);
    expect(items[0]!.children[0]!.sourceIndex).toBeUndefined(); // only root items get sourceIndex
  });

  it("handles uppercase X as checked", () => {
    const items = parseChecklistItems("- [X] Done uppercase");
    expect(items[0]!.checked).toBe(true);
  });

  it("treats plain bullets (no checkbox) as null checked", () => {
    const items = parseChecklistItems("- Just a bullet point");
    expect(items[0]!.checked).toBeNull();
  });

  it("returns empty array for empty content", () => {
    expect(parseChecklistItems("")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// isChecklistItemComplete / summarizeChecklistItems
// ---------------------------------------------------------------------------

describe("isChecklistItemComplete", () => {
  it("leaf checked → complete", () => {
    const [item] = parseChecklistItems("- [x] Done");
    expect(isChecklistItemComplete(item!)).toBe(true);
  });

  it("leaf unchecked → incomplete", () => {
    const [item] = parseChecklistItems("- [ ] Todo");
    expect(isChecklistItemComplete(item!)).toBe(false);
  });

  it("parent complete only when all children checked", () => {
    const [item] = parseChecklistItems("- [ ] Parent\n  - [x] Child 1\n  - [x] Child 2");
    expect(isChecklistItemComplete(item!)).toBe(true);
  });

  it("parent incomplete when any child unchecked", () => {
    const [item] = parseChecklistItems("- [ ] Parent\n  - [x] Child 1\n  - [ ] Child 2");
    expect(isChecklistItemComplete(item!)).toBe(false);
  });
});

describe("summarizeChecklistItems", () => {
  it("counts only leaf checkbox items", () => {
    // Parent has children — leaf children are counted, not the parent
    const items = parseChecklistItems("- [ ] Parent\n  - [x] Child 1\n  - [ ] Child 2");
    const { total, checked } = summarizeChecklistItems(items);
    expect(total).toBe(2);
    expect(checked).toBe(1);
  });

  it("ignores plain bullets (null checked)", () => {
    const items = parseChecklistItems("- Just a bullet\n- [x] Actual checkbox");
    const { total, checked } = summarizeChecklistItems(items);
    expect(total).toBe(1);
    expect(checked).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// parseChecklistDocument — section routing
// ---------------------------------------------------------------------------

describe("parseChecklistSectionItems", () => {
  it("groups checklist items under markdown subheadings", () => {
    const items = parseChecklistSectionItems(
      `### Phase 1 — discovery\n\n- [x] Read docs\n- [ ] Record findings\n\n### Phase 2 — build\n\n- [ ] Ship fix`,
    );
    expect(items).toHaveLength(2);
    expect(items[0]!.kind).toBe("group");
    expect(items[0]!.text).toBe("Phase 1 — discovery");
    expect(items[0]!.children).toHaveLength(2);
    expect(items[1]!.text).toBe("Phase 2 — build");
    expect(items[0]!.sourceIndex).toBe(0);
    expect(items[1]!.sourceIndex).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Cockpit phase ordering — isChecklistItemComplete on group items +
// prioritizeIncompleteItems correctly reorders phases
// ---------------------------------------------------------------------------

describe("isChecklistItemComplete — group items (cockpit phase ordering)", () => {
  it("group with all children checked → complete", () => {
    const [group] = parseChecklistSectionItems(`### Phase 1\n- [x] Step A\n- [x] Step B`);
    expect(isChecklistItemComplete(group!)).toBe(true);
  });

  it("group with any child unchecked → incomplete", () => {
    const [group] = parseChecklistSectionItems(`### Phase 1\n- [x] Step A\n- [ ] Step B`);
    expect(isChecklistItemComplete(group!)).toBe(false);
  });

  it("group with no children → incomplete", () => {
    const [group] = parseChecklistSectionItems(`### Phase 1`);
    expect(isChecklistItemComplete(group!)).toBe(false);
  });

  it("flat phase item (checked parent, all children checked) → complete", () => {
    const [item] = parseChecklistItems("- [x] **Phase 1 — done**\n  - [x] Step A\n  - [x] Step B");
    expect(isChecklistItemComplete(item!)).toBe(true);
  });

  it("flat phase item (checked parent, some children unchecked) → incomplete", () => {
    const [item] = parseChecklistItems("- [x] **Phase 1**\n  - [x] Step A\n  - [ ] Step B");
    expect(isChecklistItemComplete(item!)).toBe(false);
  });
});

describe("prioritizeIncompleteItems — cockpit phase ordering with group phases", () => {
  it("complete group phases sort to bottom, incomplete to top", () => {
    const phases = parseChecklistSectionItems(
      `### Phase 1 — done\n- [x] Step A\n- [x] Step B\n\n### Phase 2 — active\n- [x] Step A\n- [ ] Step B\n\n### Phase 3 — todo\n- [ ] Step A`,
    );
    const sorted = prioritizeIncompleteItems(phases);
    expect(sorted[0]!.text).toBe("Phase 2 — active");
    expect(sorted[1]!.text).toBe("Phase 3 — todo");
    expect(sorted[2]!.text).toBe("Phase 1 — done");
  });

  it("complete flat-style phases sort to bottom", () => {
    const phases = parseChecklistSectionItems(
      "- [x] **Phase 1 — done**\n  - [x] Step A\n  - [x] Step B\n- [ ] **Phase 2 — active**\n  - [x] Step A\n  - [ ] Step B\n- [ ] **Phase 3 — todo**\n  - [ ] Step A",
    );
    const sorted = prioritizeIncompleteItems(phases);
    expect(sorted[0]!.text).toContain("Phase 2");
    expect(sorted[1]!.text).toContain("Phase 3");
    expect(sorted[2]!.text).toContain("Phase 1");
  });

  it("sourceIndex preserved after sort so phase labels remain correct", () => {
    const phases = parseChecklistSectionItems(
      `### Phase 1 — done\n- [x] Step A\n\n### Phase 2 — active\n- [ ] Step A`,
    );
    const sorted = prioritizeIncompleteItems(phases);
    expect(sorted[0]!.sourceIndex).toBe(1);
    expect(sorted[1]!.sourceIndex).toBe(0);
  });
});

describe("parseChecklistDocument", () => {
  const doc = `## Status: 🟡 In progress

## What's left

- [ ] Phase 1

## Phases

### Phase 1 — discovery

- [x] Read docs
- [ ] Record findings

### Phase 2 — build

- [ ] Ship fix

## Outputs

- [ ] output.md
`;

  it("routes items to whatsLeft, phases, outputs", () => {
    const parsed = parseChecklistDocument(doc);
    expect(parsed.whatsLeft).toHaveLength(1);
    expect(parsed.phases).toHaveLength(2);
    expect(parsed.phases[0]!.kind).toBe("group");
    expect(parsed.phases[0]!.children).toHaveLength(2);
    expect(parsed.outputs).toHaveLength(1);
    expect(parsed.hasStructuredSurface).toBe(true);
  });

  it("returns empty arrays for missing sections", () => {
    const parsed = parseChecklistDocument(
      "## Status: 🟡 In progress\n\nNo structured sections here.",
    );
    expect(parsed.whatsLeft).toHaveLength(0);
    expect(parsed.phases).toHaveLength(0);
    expect(parsed.outputs).toHaveLength(0);
    expect(parsed.hasStructuredSurface).toBe(false);
  });

  it("captures narrative sections separately", () => {
    const parsed = parseChecklistDocument(doc);
    const headings = parsed.narrativeSections.map((s) => s.heading);
    expect(headings).toContain("Status: 🟡 In progress");
    expect(headings).not.toContain("Phases");
    expect(headings).not.toContain("What's left");
    expect(headings).not.toContain("Outputs");
  });

  it("preserves grouped phase headings in the E0008/T002-style regression example", () => {
    const parsed = parseChecklistDocument(`## Phases

### Phase 1 — investigation + seam confirmation

- [x] Read both T001 artifacts fully before editing anything
- [x] Inspect existing flag/mode usage in every target repo
- [ ] Verify the km-user TOTP secret dependency/risk early

### Phase 4 — Category A: split DB envs, minimal runtime seam

- [ ] Implement km-logger fork DB target selection
- [ ] Implement km-user fork DB target selection
- [ ] Implement km-staking fork DB target selection

### Phase 7 — operator review + follow-up fixes

- [ ] Present the implementation summary and deviations from T001
- [ ] Collect operator feedback
- [ ] Apply final fixes if needed
`);
    expect(parsed.phases).toHaveLength(3);
    expect(parsed.phases[0]!.kind).toBe("group");
    expect(parsed.phases[0]!.text).toBe("Phase 1 — investigation + seam confirmation");
    expect(parsed.phases[0]!.children).toHaveLength(3);
    expect(parsed.phases[1]!.text).toContain("Category A");
    expect(parsed.phases[2]!.text).toContain("operator review + follow-up fixes");
  });
});

// ---------------------------------------------------------------------------
// parseTraceDocument
// ---------------------------------------------------------------------------

describe("parseTraceDocument", () => {
  const traceContent = `← [checklist](../checklist.md)

# Trace

### 2026-04-30 14:00 — First entry

Some work done here.

### 2026-04-30 15:00 — Second entry

More work.
`;

  it("parses trace entries in order", () => {
    const doc = parseTraceDocument(traceContent);
    expect(doc.entries).toHaveLength(2);
    expect(doc.entries[0]!.heading).toContain("First entry");
    expect(doc.entries[1]!.heading).toContain("Second entry");
  });

  it("assigns sourceIndex to each entry", () => {
    const doc = parseTraceDocument(traceContent);
    expect(doc.entries[0]!.sourceIndex).toBe(0);
    expect(doc.entries[1]!.sourceIndex).toBe(1);
  });

  it("marks hasStructuredSurface true when entries exist", () => {
    const doc = parseTraceDocument(traceContent);
    expect(doc.hasStructuredSurface).toBe(true);
  });

  it("returns empty entries for content with no headings", () => {
    const doc = parseTraceDocument("Just plain text, no trace headings.");
    expect(doc.entries).toHaveLength(0);
    expect(doc.hasStructuredSurface).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isDoneTask / isActiveTask / isTodoTask — regression for T024 false-positive
// ---------------------------------------------------------------------------

describe("isDoneTask", () => {
  it("✅ prefix → done", () => {
    expect(isDoneTask(makeTaskSummary({ statusText: "✅ Done — accepted" }))).toBe(true);
  });

  it("❌ prefix → done", () => {
    expect(isDoneTask(makeTaskSummary({ statusText: "❌ Cancelled" }))).toBe(true);
  });

  it("'cancelled' substring → done", () => {
    expect(isDoneTask(makeTaskSummary({ statusText: "Task cancelled" }))).toBe(true);
  });

  it("🟡 with 'done' in description body is NOT done (T005 regression)", () => {
    // This was the actual bug: "🟡 In progress — import/export done; ..."
    expect(
      isDoneTask(
        makeTaskSummary({ statusText: "🟡 In progress — import/export done; awaiting review" }),
      ),
    ).toBe(false);
  });

  it("plain 'done' substring is NOT done (removed loose heuristic)", () => {
    expect(isDoneTask(makeTaskSummary({ statusText: "Phase 2 done, phase 3 pending" }))).toBe(
      false,
    );
  });
});

describe("isActiveTask", () => {
  it("🟡 prefix → active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "🟡 In progress" }))).toBe(true);
  });

  it("'blocked' in status → active", () => {
    expect(
      isActiveTask(makeTaskSummary({ statusText: "🟡 Phase 4 blocked — ⛔ E0001/T008" })),
    ).toBe(true);
  });

  it("✅ done task is not active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "✅ Done" }))).toBe(false);
  });

  it("🟡 Not started is not active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "🟡 Not started" }))).toBe(false);
  });
});

describe("isTodoTask", () => {
  it("🔴 prefix → todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "🔴 Not started" }))).toBe(true);
  });

  it("🔵 prefix → todo (proposed)", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "🔵 Proposed" }))).toBe(true);
  });

  it("🟡 Not started → todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "🟡 Not started" }))).toBe(true);
  });

  it("✅ done is not todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "✅ Done" }))).toBe(false);
  });
});

describe("compactStatus", () => {
  it("🟡 Not started → 'Not started'", () => {
    expect(compactStatus("🟡 Not started")).toBe("Not started");
  });

  it("🟡 In progress → 'Active'", () => {
    expect(compactStatus("🟡 In progress")).toBe("Active");
  });

  it("✅ Done → 'Done'", () => {
    expect(compactStatus("✅ Done")).toBe("Done");
  });

  it("null → 'Unknown'", () => {
    expect(compactStatus(null)).toBe("Unknown");
  });
});

describe("statusToneClass", () => {
  it("🟡 Not started → 'todo'", () => {
    expect(statusToneClass("🟡 Not started")).toBe("todo");
  });

  it("🟡 In progress → 'active'", () => {
    expect(statusToneClass("🟡 In progress")).toBe("active");
  });

  it("✅ Done → 'done'", () => {
    expect(statusToneClass("✅ Done")).toBe("done");
  });
});

// ---------------------------------------------------------------------------
// isPhaseHeading
// ---------------------------------------------------------------------------

describe("isPhaseHeading", () => {
  it("matches 'Phase 0: Title'", () =>
    expect(isPhaseHeading("Phase 0: Source preparation")).toBe(true));
  it("matches 'Phase 1 — Title'", () =>
    expect(isPhaseHeading("Phase 1 — Narration draft")).toBe(true));
  it("matches 'Phase 2 Title'", () => expect(isPhaseHeading("Phase 2 PPTX generation")).toBe(true));
  it("does not match '## Phases' (container heading)", () =>
    expect(isPhaseHeading("Phases")).toBe(false));
  it("does not match '## Goal'", () => expect(isPhaseHeading("Goal")).toBe(false));
  it("does not match '## 👉 What's left'", () =>
    expect(isPhaseHeading("👉 What's left")).toBe(false));
});

// ---------------------------------------------------------------------------
// isSectionBodyComplete
// ---------------------------------------------------------------------------

describe("isSectionBodyComplete", () => {
  const tableComplete = "| Step | Status |\n|---|---|\n| Write doc | ✅ |\n| Add sources | ✅ |";
  const tableIncomplete = "| Step | Status |\n|---|---|\n| Write doc | ✅ |\n| Download | 🔴 |";
  const checkboxComplete = "- [x] Step A\n- [x] Step B";
  const checkboxIncomplete = "- [x] Step A\n- [ ] Step B";

  it("table with all ✅ → complete", () => expect(isSectionBodyComplete(tableComplete)).toBe(true));
  it("table with any 🔴 → incomplete", () =>
    expect(isSectionBodyComplete(tableIncomplete)).toBe(false));
  it("checkbox all checked → complete", () =>
    expect(isSectionBodyComplete(checkboxComplete)).toBe(true));
  it("checkbox with unchecked → incomplete", () =>
    expect(isSectionBodyComplete(checkboxIncomplete)).toBe(false));
  it("empty body → incomplete", () => expect(isSectionBodyComplete("")).toBe(false));
});

// ---------------------------------------------------------------------------
// sortPhaseHeadingSections — cockpit sort for ## Phase N heading style
// ---------------------------------------------------------------------------

describe("sortPhaseHeadingSections", () => {
  const makeSection = (heading: string, body: string) => ({ heading, body });

  it("moves complete ## Phase N sections to bottom, incomplete to top", () => {
    const sections = [
      makeSection("👉 What's left", "- [ ] something"),
      makeSection("Phase 0: done", "| S | ✅ |"),
      makeSection("Phase 1: done", "| S | ✅ |"),
      makeSection("Phase 2: active", "| S | ✅ |\n| T | 🔴 |"),
      makeSection("Phase 3: todo", "| S | 🔴 |"),
    ];
    const sorted = sortPhaseHeadingSections(sections);
    // Non-phase sections stay in place
    expect(sorted[0]!.heading).toBe("👉 What's left");
    // Phase slots 1-4: incomplete first (Phase 2, Phase 3), complete last (Phase 0, Phase 1)
    expect(sorted[1]!.heading).toBe("Phase 2: active");
    expect(sorted[2]!.heading).toBe("Phase 3: todo");
    expect(sorted[3]!.heading).toBe("Phase 0: done");
    expect(sorted[4]!.heading).toBe("Phase 1: done");
  });

  it("leaves non-phase sections in their original positions", () => {
    const sections = [
      makeSection("Background", "text"),
      makeSection("Phase 0: done", "| S | ✅ |"),
      makeSection("Notes", "appendix text"),
      makeSection("Phase 1: todo", "| S | 🔴 |"),
    ];
    const sorted = sortPhaseHeadingSections(sections);
    expect(sorted[0]!.heading).toBe("Background");
    // Phase 1 (todo) swaps into slot 1, Phase 0 (done) into slot 3
    expect(sorted[1]!.heading).toBe("Phase 1: todo");
    expect(sorted[2]!.heading).toBe("Notes");
    expect(sorted[3]!.heading).toBe("Phase 0: done");
  });

  it("returns unchanged when fewer than 2 phase sections", () => {
    const sections = [makeSection("Phase 0: done", "| S | ✅ |"), makeSection("Notes", "text")];
    const sorted = sortPhaseHeadingSections(sections);
    expect(sorted[0]!.heading).toBe("Phase 0: done");
    expect(sorted[1]!.heading).toBe("Notes");
  });
});
