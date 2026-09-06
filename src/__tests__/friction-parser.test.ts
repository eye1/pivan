import { describe, expect, it } from "vitest";
import { countFrictionEntries } from "../parsers/friction-parser";

const heading = "### 2026-09-06 08:10 — Finding";

describe("countFrictionEntries", () => {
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
