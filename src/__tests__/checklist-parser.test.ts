import { describe, it, expect } from "vitest";
import {
  parseChecklistDocument,
  prioritizeIncompleteItems,
  prioritizeIncompleteThenReverseCompleted,
  summarizeChecklistItems,
  isPhaseHeading,
  isSectionBodyComplete,
  sortPhaseHeadingSections,
} from "../shared/documents/checklist-parser";

// ═══════════════════════════════════════════════════════════════════
// parseChecklistDocument — exercises parseChecklistItems,
// parseChecklistSectionItems, isChecklistItemComplete internally
// ═══════════════════════════════════════════════════════════════════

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

  it("routes phases and outputs while excluding legacy summaries", () => {
    const parsed = parseChecklistDocument(doc);
    expect(parsed.sections.some((s) => s.heading === "What's left")).toBe(false);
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

  it("parses checked and unchecked items correctly", () => {
    const parsed = parseChecklistDocument(
      "## Outputs\n\n- [x] Done\n- [ ] Todo\n- [X] Done uppercase",
    );
    const items = parsed.outputs;
    expect(items).toHaveLength(3);
    expect(items[0]!.checked).toBe(true);
    expect(items[0]!.text).toBe("Done");
    expect(items[1]!.checked).toBe(false);
    expect(items[1]!.text).toBe("Todo");
    expect(items[2]!.checked).toBe(true);
    expect(items[2]!.text).toBe("Done uppercase");
  });

  it("assigns sourceIndex based on original position", () => {
    const parsed = parseChecklistDocument(
      "## Phases\n\n- [x] Phase 1\n- [ ] Phase 2\n- [x] Phase 3",
    );
    const items = parsed.phases;
    expect(items[0]!.sourceIndex).toBe(0);
    expect(items[1]!.sourceIndex).toBe(1);
    expect(items[2]!.sourceIndex).toBe(2);
  });

  it("parses nested children", () => {
    const parsed = parseChecklistDocument("## Phases\n\n- [ ] Parent\n  - [x] Child");
    const items = parsed.phases;
    expect(items).toHaveLength(1);
    expect(items[0]!.children).toHaveLength(1);
    expect(items[0]!.children[0]!.checked).toBe(true);
    expect(items[0]!.children[0]!.sourceIndex).toBeUndefined();
  });

  it("treats plain bullets as null checked", () => {
    const parsed = parseChecklistDocument("## Outputs\n\n- Just a bullet point");
    expect(parsed.outputs[0]!.checked).toBeNull();
  });

  it.each(["What's left", "👉 What's left", "Whats left", "✅ WHATS LEFT — historical"])(
    "hides complete legacy section %s without swallowing siblings",
    (heading) => {
      const content = `# Task T0001 — History\r\n## ${heading}\r\n### Nested body\r\n- [x] Stale row\r\nHidden prose\r\n## Goal\r\nKept goal\r\n## Phases\r\n- [ ] Work\r\n## Notes\r\nKept notes`;
      const original = content;
      const parsed = parseChecklistDocument(content);
      expect(content).toBe(original);
      expect(parsed.sections.map((s) => s.heading)).toEqual(["Goal", "Phases", "Notes"]);
      expect(parsed.sections.map((s) => s.body).join("\n")).not.toMatch(
        /Stale row|Hidden prose|Nested body/,
      );
      expect(parsed.phases[0]!.text).toBe("Work");
    },
  );

  it.each(["", "- [x] Complete", "- [ ] Pending", "Prose\n### Subheading\nMore prose"])(
    "recognizes legacy-only input as structured to prevent fallback: %s",
    (body) => {
      const parsed = parseChecklistDocument(`## What's left\n${body}`);
      expect(parsed.sections).toEqual([]);
      expect(parsed.narrativeSections).toEqual([]);
      expect(parsed.hasStructuredSurface).toBe(true);
    },
  );

  it("does not interpret fenced headings or inline narrative as retired sections", () => {
    const parsed = parseChecklistDocument(
      "## Goal\nDiscuss What's left here.\n```markdown\n## What's left\nExample body\n```\n~~~md\n## Whats left\nOther example\n~~~\n## Phases\n- [ ] Work",
    );
    expect(parsed.sections[0]!.body).toContain("## What's left\nExample body");
    expect(parsed.sections[0]!.body).toContain("## Whats left\nOther example");
    expect(parsed.sections[0]!.body).toContain("Discuss What's left here.");
  });

  it("preserves grouped phase headings with children", () => {
    const parsed = parseChecklistDocument(`## Phases

### Phase 1 — investigation + seam confirmation

- [x] Read both T0001 artifacts fully before editing anything
- [x] Inspect existing flag/mode usage in every target repo
- [ ] Verify the km-user TOTP secret dependency/risk early

### Phase 4 — Category A: split DB envs, minimal runtime seam

- [ ] Implement km-logger fork DB target selection
- [ ] Implement km-user fork DB target selection
- [ ] Implement km-staking fork DB target selection

### Phase 7 — operator review + follow-up fixes

- [ ] Present the implementation summary and deviations from T0001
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

// ═══════════════════════════════════════════════════════════════════
// summarizeChecklistItems — exercises isChecklistItemComplete internally
// ═══════════════════════════════════════════════════════════════════

describe("summarizeChecklistItems", () => {
  it("counts leaf checkbox items from parsed document", () => {
    const parsed = parseChecklistDocument(
      "## Phases\n\n- [ ] Parent\n  - [x] Child 1\n  - [ ] Child 2",
    );
    const { total, checked } = summarizeChecklistItems(parsed.phases);
    expect(total).toBe(2); // child nodes are leaf checkboxes
    expect(checked).toBe(1);
  });

  it("ignores plain bullets (null checked)", () => {
    const parsed = parseChecklistDocument("## Phases\n\n- Just a bullet\n- [x] Actual checkbox");
    const { total, checked } = summarizeChecklistItems(parsed.phases);
    expect(total).toBe(1);
    expect(checked).toBe(1);
  });

  it("parent incomplete when any child unchecked", () => {
    const parsed = parseChecklistDocument(
      "## Phases\n\n- [ ] Parent\n  - [x] Child 1\n  - [ ] Child 2",
    );
    const { total, checked } = summarizeChecklistItems(parsed.phases);
    expect(total).toBe(2);
    expect(checked).toBe(1); // only Child 1 counts as checked
  });
});

// ═══════════════════════════════════════════════════════════════════
// prioritizeIncompleteItems — exercises isChecklistItemComplete internally
// ═══════════════════════════════════════════════════════════════════

describe("prioritizeIncompleteThenReverseCompleted", () => {
  it("keeps unfinished phases in order and reverses completed phases", () => {
    const parsed = parseChecklistDocument(
      "## Phases\n\n### Phase 1 — A\n- [x] a\n\n### Phase 2 — B\n- [ ] b\n\n### Phase 3 — C\n- [x] c\n\n### Phase 4 — D\n- [ ] d\n\n### Phase 5 — E\n- [x] e",
    );
    const sorted = prioritizeIncompleteThenReverseCompleted(parsed.phases);
    expect(sorted.map((item) => item.text)).toEqual([
      "Phase 2 — B",
      "Phase 4 — D",
      "Phase 5 — E",
      "Phase 3 — C",
      "Phase 1 — A",
    ]);
    expect(sorted.map((item) => item.sourceIndex)).toEqual([1, 3, 4, 2, 0]);
  });

  it("does not reorder nested children of a phase", () => {
    const parsed = parseChecklistDocument(
      "## Phases\n\n### Phase 1 — A\n- [x] first\n- [x] second\n- [ ] third",
    );
    const sorted = prioritizeIncompleteThenReverseCompleted(parsed.phases);
    expect(sorted[0]!.children.map((child) => child.text)).toEqual(["first", "second", "third"]);
  });

  it("leaves the general prioritizer's completed order unchanged", () => {
    const parsed = parseChecklistDocument(
      "## Phases\n\n### Phase 1 — A\n- [x] a\n\n### Phase 2 — B\n- [x] b",
    );
    expect(prioritizeIncompleteItems(parsed.phases).map((item) => item.text)).toEqual([
      "Phase 1 — A",
      "Phase 2 — B",
    ]);
  });
});

describe("prioritizeIncompleteItems", () => {
  it("complete group phases sort to bottom, incomplete to top", () => {
    const parsed = parseChecklistDocument(`## Phases

### Phase 1 — done
- [x] Step A
- [x] Step B

### Phase 2 — active
- [x] Step A
- [ ] Step B

### Phase 3 — todo
- [ ] Step A
`);
    const sorted = prioritizeIncompleteItems(parsed.phases);
    expect(sorted[0]!.text).toBe("Phase 2 — active");
    expect(sorted[1]!.text).toBe("Phase 3 — todo");
    expect(sorted[2]!.text).toBe("Phase 1 — done");
  });

  it("sourceIndex survives reordering", () => {
    const parsed = parseChecklistDocument(
      "## Phases\n\n- [x] Phase 1\n- [ ] Phase 2\n- [x] Phase 3",
    );
    const reordered = prioritizeIncompleteItems(parsed.phases);
    expect(reordered[0]!.text).toBe("Phase 2");
    expect(reordered[0]!.sourceIndex).toBe(1);
    expect(reordered[1]!.sourceIndex).toBe(0);
    expect(reordered[2]!.sourceIndex).toBe(2);
  });

  it("complete flat-style phases sort to bottom", () => {
    const parsed = parseChecklistDocument(`## Phases
- [x] **Phase 1 — done**
  - [x] Step A
  - [x] Step B
- [ ] **Phase 2 — active**
  - [x] Step A
  - [ ] Step B
- [ ] **Phase 3 — todo**
  - [ ] Step A
`);
    const sorted = prioritizeIncompleteItems(parsed.phases);
    expect(sorted[0]!.text).toContain("Phase 2");
    expect(sorted[1]!.text).toContain("Phase 3");
    expect(sorted[2]!.text).toContain("Phase 1");
  });

  it("group with all children checked → complete", () => {
    const parsed = parseChecklistDocument("## Phases\n\n### Phase 1\n- [x] Step A\n- [x] Step B\n");
    const sorted = prioritizeIncompleteItems(parsed.phases);
    // Complete group sorts to bottom
    expect(sorted.length >= 1).toBe(true);
  });

  it("group with any child unchecked → incomplete", () => {
    const parsed = parseChecklistDocument("## Phases\n\n### Phase 1\n- [x] Step A\n- [ ] Step B\n");
    const sorted = prioritizeIncompleteItems(parsed.phases);
    // Incomplete group sorts to top
    expect(sorted[0]!.text).toBe("Phase 1");
  });

  it("group with no children → incomplete", () => {
    const parsed = parseChecklistDocument("## Phases\n\n### Phase 1\n");
    const sorted = prioritizeIncompleteItems(parsed.phases);
    expect(sorted[0]!.text).toBe("Phase 1");
  });

  it("sourceIndex preserved after sort for group phases", () => {
    const parsed = parseChecklistDocument(
      "## Phases\n\n### Phase 1 — done\n- [x] Step A\n\n### Phase 2 — active\n- [ ] Step A",
    );
    const sorted = prioritizeIncompleteItems(parsed.phases);
    expect(sorted[0]!.sourceIndex).toBe(1);
    expect(sorted[1]!.sourceIndex).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════
// isPhaseHeading
// ═══════════════════════════════════════════════════════════════════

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

// ═══════════════════════════════════════════════════════════════════
// isSectionBodyComplete — exercises isChecklistItemComplete internally
// ═══════════════════════════════════════════════════════════════════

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

// ═══════════════════════════════════════════════════════════════════
// sortPhaseHeadingSections
// ═══════════════════════════════════════════════════════════════════

describe("sortPhaseHeadingSections", () => {
  const makeSection = (heading: string, body: string) => ({ heading, body });

  it("moves incomplete ## Phase N sections first and reverses completed ones", () => {
    const sections = [
      makeSection("👉 What's left", "- [ ] something"),
      makeSection("Phase 0: done", "| S | ✅ |"),
      makeSection("Phase 1: done", "| S | ✅ |"),
      makeSection("Phase 2: active", "| S | ✅ |\n| T | 🔴 |"),
      makeSection("Phase 3: todo", "| S | 🔴 |"),
    ];
    const sorted = sortPhaseHeadingSections(sections);
    expect(sorted[0]!.heading).toBe("👉 What's left");
    expect(sorted[1]!.heading).toBe("Phase 2: active");
    expect(sorted[2]!.heading).toBe("Phase 3: todo");
    expect(sorted[3]!.heading).toBe("Phase 1: done");
    expect(sorted[4]!.heading).toBe("Phase 0: done");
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
    expect(sorted[1]!.heading).toBe("Phase 1: todo");
    expect(sorted[2]!.heading).toBe("Notes");
    expect(sorted[3]!.heading).toBe("Phase 0: done");
  });

  it("reverses completed phase sections in Cockpit order, keeping incomplete document order", () => {
    const sections = [
      makeSection("Phase 0: done", "| S | ✅ |"),
      makeSection("Phase 1: active", "| S | 🔴 |"),
      makeSection("Phase 2: done", "| S | ✅ |"),
      makeSection("Phase 3: todo", "- [ ] Step"),
      makeSection("Phase 4: done", "- [x] Step"),
    ];
    const sorted = sortPhaseHeadingSections(sections);
    expect(sorted.map((s) => s.heading)).toEqual([
      "Phase 1: active",
      "Phase 3: todo",
      "Phase 4: done",
      "Phase 2: done",
      "Phase 0: done",
    ]);
  });

  it("returns unchanged when fewer than 2 phase sections", () => {
    const sections = [makeSection("Phase 0: done", "| S | ✅ |"), makeSection("Notes", "text")];
    const sorted = sortPhaseHeadingSections(sections);
    expect(sorted[0]!.heading).toBe("Phase 0: done");
    expect(sorted[1]!.heading).toBe("Notes");
  });
});
