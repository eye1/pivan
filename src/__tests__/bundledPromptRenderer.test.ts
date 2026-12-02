import { describe, expect, it } from "vitest";
import { renderBundledPromptTemplate } from "../lib/bundledPromptRenderer";
import type { BundledPromptTemplate } from "../services/promptTemplates";

function template(content: string): BundledPromptTemplate {
  return {
    id: "epic-assistant",
    relativePath: ".agents/prompts/epic-assistant.md",
    path: "/ws/.agents/prompts/epic-assistant.md",
    content,
  };
}

describe("renderBundledPromptTemplate", () => {
  it("preserves scalar conversion and null/undefined empty values", () => {
    expect(
      renderBundledPromptTemplate(
        template("{{number}}/{{boolean}}/{{nil}}/{{absent}}"),
        ["number", "boolean", "nil", "absent"],
        [],
        { number: 42, boolean: false, nil: null, absent: undefined },
      ),
    ).toBe("42/false//");
  });
  it("renders repeated placeholders without interpreting inserted braces", () => {
    const rendered = renderBundledPromptTemplate(
      template("Hello {{name}} {{name}} {{body}}"),
      ["name", "body"],
      ["name", "body"],
      { name: "Pivan", body: "literal {{notASecondPass}}" },
    );

    expect(rendered).toBe("Hello Pivan Pivan literal {{notASecondPass}}");
  });

  it("rejects unknown placeholders and unexpected values", () => {
    expect(() =>
      renderBundledPromptTemplate(template("Hello {{unknown}}"), ["name"], ["name"], {
        name: "Pivan",
      }),
    ).toThrow(/unknown placeholder/);

    expect(() =>
      renderBundledPromptTemplate(template("Hello {{name}}"), ["name"], ["name"], {
        name: "Pivan",
        extra: "nope",
      }),
    ).toThrow(/unexpected supplied value/);
  });

  it("rejects missing required placeholders and unresolved syntax", () => {
    expect(() =>
      renderBundledPromptTemplate(template("Hello {{name}}"), ["name"], ["name", "body"], {
        name: "Pivan",
      }),
    ).toThrow(/missing required value/);

    expect(() =>
      renderBundledPromptTemplate(template("Hello"), ["name"], ["name"], { name: "Pivan" }),
    ).toThrow(/required placeholder .* is not present/);

    expect(() =>
      renderBundledPromptTemplate(template("Hello {{ name"), ["name"], [], { name: "Pivan" }),
    ).toThrow(/unresolved placeholder syntax/);
  });
});
