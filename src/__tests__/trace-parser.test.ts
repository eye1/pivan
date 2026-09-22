import { describe, it, expect } from "vitest";
import { parseTraceDocument } from "../features/cockpit/domain/trace-parser";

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
