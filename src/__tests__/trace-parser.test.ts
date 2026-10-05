import { describe, it, expect } from "vitest";
import {
  buildNewestFirstTraceEntries,
  parseTraceDocument,
  parseTraceEntryHeading,
} from "../shared/documents/trace-parser";
import { mixedTraceContent, traceBodyMarkers } from "./factories/trace";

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

  it("keeps canonical named and note-less entries independent and sorts copies newest-first", () => {
    const doc = parseTraceDocument(mixedTraceContent);
    expect(doc.entries).toHaveLength(5);
    expect(doc.entries.map((entry) => entry.sourceIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(doc.entries.map((entry) => entry.body)).toEqual(
      traceBodyMarkers.map((marker) => `- ${marker}`),
    );
    const snapshot = structuredClone(doc.entries);
    expect(buildNewestFirstTraceEntries(doc.entries).map((entry) => entry.sourceIndex)).toEqual([
      4, 3, 2, 1, 0,
    ]);
    expect(doc.entries).toEqual(snapshot);
    expect(parseTraceEntryHeading(doc.entries[1].heading)).toEqual({
      timestamp: "2026-10-05 14:44",
      note: "",
    });
  });

  it.each([2, 3, 4, 5, 6])(
    "accepts all-note-less H%i entries with CRLF and empty bodies",
    (level) => {
      const heading = "#".repeat(level);
      const doc = parseTraceDocument(
        `${heading} 2026-10-05 14:48\r\n\r\n${heading} 2026-10-05 14:48\r\n`,
      );
      expect(doc.entries.map((entry) => entry.body)).toEqual(["", ""]);
      expect(buildNewestFirstTraceEntries(doc.entries).map((entry) => entry.sourceIndex)).toEqual([
        1, 0,
      ]);
    },
  );

  it("preserves date-only midnight normalization and timestamp order over append order", () => {
    const doc = parseTraceDocument(
      [
        "### 2026-10-06 — future",
        "### 2026-10-05 14:48",
        "### 2026-10-05",
        "### 2026-10-05 00:00 — midnight",
        "### 2026-10-04 23:59 — older clock",
      ].join("\n"),
    );
    expect(buildNewestFirstTraceEntries(doc.entries).map((entry) => entry.sourceIndex)).toEqual([
      0, 1, 3, 2, 4,
    ]);
  });

  it.each(["```markdown", "~~~markdown", "  ````markdown"])(
    "preserves fenced headings inside %s",
    (fence) => {
      const marker = fence.trimStart().match(/^(`+|~+)/)![0];
      const body = [
        "- [link](plan.md)",
        "#### Ordinary subheading",
        fence,
        "### 2026-10-06 15:00 — example",
        "### 2026-10-07 15:00",
        marker[0] === "`" ? "~~~" : "```", // other fence cannot close this block
        marker.slice(1), // shorter fence cannot close this block
        marker + " not a closing fence",
        marker,
        "- body after fence",
      ].join("\n");
      const doc = parseTraceDocument(
        `### 2026-10-05 14:42 — named\n${body}\n### 2026-10-05 14:48\n- next`,
      );
      expect(doc.entries.map((entry) => entry.body)).toEqual([body, "- next"]);
    },
  );

  it("keeps unclosed fenced examples in intro or body", () => {
    expect(parseTraceDocument("```\n### 2026-10-05 14:48\n- example").hasStructuredSurface).toBe(
      false,
    );
    const body = "~~~\n### 2026-10-05 14:48\n- example";
    expect(parseTraceDocument(`### 2026-10-05 14:42\n${body}`).entries[0].body).toBe(body);
  });

  it.each([
    "# 2026-10-05 14:48",
    "####### 2026-10-05 14:48",
    "- 2026-10-05 14:48",
    "### Work on 2026-10-05",
    "### 2026-10-5 14:48",
    "### 2026-10-05 1:48",
    "### 2026-10-05 14:48:00",
    "### 2026-10-05T14:48Z",
    "### 2026-10-05 —",
    "### 2026-10-05 - hyphen note",
    "### 2026-10-05 arbitrary prose",
  ])("leaves unsupported heading %s as content", (content) => {
    const doc = parseTraceDocument(content);
    expect(doc.hasStructuredSurface).toBe(false);
    expect(doc.intro).toBe(content);
  });

  it("retains conservative display fallback for unrecognized headings", () => {
    expect(parseTraceEntryHeading("Ordinary heading")).toEqual({
      timestamp: null,
      note: "Ordinary heading",
    });
  });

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
