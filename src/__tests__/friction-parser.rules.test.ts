import { describe, expect, it } from "vitest";
import sharedCases from "../../test-fixtures/friction-entries.json";
import {
  countUnprocessedFrictionEntries,
  parseFrictionEntries,
  parseFrictionDocument,
} from "../features/cockpit/domain/friction-parser";

const heading = "### 2026-09-06 08:10 — Finding";

const countFrictionEntries = (content: string | null) => parseFrictionEntries(content).length;

describe("friction entry counting", () => {
  it.each(sharedCases)("matches the native summary: $name", ({ content, count, unprocessed }) => {
    const entries = parseFrictionEntries(content);
    expect(entries).toHaveLength(count);
    expect(countUnprocessedFrictionEntries(entries)).toBe(unprocessed);
  });

  it("retains all introductory markdown without changing canonical bodies or count", () => {
    const intro =
      "← [checklist](checklist.md)\n# Friction — Task\n\nKeep this context.\n```md\n" +
      heading +
      "\n```";
    const content = intro + "\n\n" + heading + "\n- Finding: real\n- Routed to: epic task";
    const document = parseFrictionDocument(content);
    expect(document.intro).toBe(intro);
    expect(document.entries).toEqual(parseFrictionEntries(content));
    expect(document.entries).toHaveLength(countFrictionEntries(content));
    expect(document.entries[0].body).toBe("- Finding: real\n- Routed to: epic task");
    expect(parseFrictionDocument(null)).toEqual({ intro: "", entries: [] });
    expect(parseFrictionDocument(intro)).toEqual({ intro, entries: [] });
  });
  it("extracts bodies and unfenced scope/routing without promoting examples", () => {
    const content = [
      "# Friction",
      heading,
      "- Scope: task",
      "- Finding: multiline",
      "  continuation",
      "```md",
      heading,
      "- Scope: fake",
      "- Routed to: fake",
      "```",
      "- Routed to: E0005/T0877",
      heading,
      "- Finding: second",
    ].join("\r\n");
    const entries = parseFrictionEntries(content);
    expect(entries).toHaveLength(countFrictionEntries(content));
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ heading, scope: "task", routedTo: "E0005/T0877" });
    expect(entries[0].body).toContain("- Finding: multiline\n  continuation");
    expect(entries[1]).toEqual({
      heading,
      body: "- Finding: second",
      scope: null,
      routedTo: null,
      processed: false,
    });
  });
  it("keeps new-format Type/Layer/Recurs lines in the body and treats an omitted Routed to as unrouted", () => {
    const content = [
      "# Friction",
      heading,
      "- Scope: harness",
      "- Type: tooling-breakdown",
      "- Layer: cli",
      "- Finding: task-pr read main instead of the worktree branch.",
      "- Evidence: PR 1158 needed an explicit --head.",
      "- Recurs: epics/E0007-x/T0391-y/friction.md",
    ].join("\n");
    const entries = parseFrictionEntries(content);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ heading, scope: "harness", routedTo: null });
    expect(entries[0].body).toBe(
      [
        "- Scope: harness",
        "- Type: tooling-breakdown",
        "- Layer: cli",
        "- Finding: task-pr read main instead of the worktree branch.",
        "- Evidence: PR 1158 needed an explicit --head.",
        "- Recurs: epics/E0007-x/T0391-y/friction.md",
      ].join("\n"),
    );
  });
  it.each([null, "", " \n\t", "# Friction\n\n- Finding: body only", "### Ordinary heading"])(
    "returns zero for content without entries: %j",
    (content) => expect(countFrictionEntries(content)).toBe(0),
  );

  it.each(["\n", "\r\n"])("counts all findings once with %j line endings", (newline) => {
    const content = [
      "← [checklist](checklist.md)",
      "# Friction — Task",
      heading,
      "- Scope: task",
      "- Category: learning",
      "- Finding: first body bullet",
      "- Finding: second body bullet",
      "- Evidence: test",
      "- Routed to: epic task",
      heading,
      "- Routed to: E0001 proposal",
      heading,
    ].join(newline);
    expect(countFrictionEntries(content)).toBe(3);
  });

  it("ignores noncanonical and nested headings and empty labels", () => {
    expect(
      countFrictionEntries(
        [
          "## 2026-09-06 08:10 — Wrong level",
          "#### 2026-09-06 08:10 — Nested body",
          "### 2026-09-06 — Missing time",
          "### 2026-09-06 08:10 — ",
          "### 2026-09-06 08:10 — \t",
          `    ${heading}`,
          `> ${heading}`,
          `- ${heading}`,
        ].join("\n"),
      ),
    ).toBe(0);
  });

  it.each(["```", "~~~", "````", "~~~~"])("ignores fenced examples using %s", (fence) => {
    expect(
      countFrictionEntries([heading, `${fence}markdown`, heading, fence, heading].join("\n")),
    ).toBe(2);
  });

  it("requires a matching, sufficiently long closing fence without trailing text", () => {
    expect(
      countFrictionEntries(
        [
          "   ````markdown",
          heading,
          "~~~",
          heading,
          "```",
          heading,
          "````not a close",
          heading,
          "  `````  ",
          heading,
        ].join("\n"),
      ),
    ).toBe(1);
  });

  it("ignores the remainder of an unclosed fence", () => {
    expect(countFrictionEntries([heading, "~~~", heading].join("\n"))).toBe(1);
  });
});
