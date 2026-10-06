import { describe, expect, it } from "vitest";
import { renderWorkspacePromptTemplate } from "../lib/workspacePromptRenderer";
import type { WorkspacePromptTemplate } from "../services/promptTemplates";

function template(content: string): WorkspacePromptTemplate {
  return {
    id: "epic-assistant",
    relativePath: ".agents/prompts/epic-assistant.md",
    path: "/ws/.agents/prompts/epic-assistant.md",
    content,
  };
}

describe("renderWorkspacePromptTemplate", () => {
  it("preserves scalar conversion and null/undefined empty values", () => {
    expect(
      renderWorkspacePromptTemplate(
        template("{{number}}/{{boolean}}/{{nil}}/{{absent}}"),
        ["number", "boolean", "nil", "absent"],
        [],
        { number: 42, boolean: false, nil: null, absent: undefined },
      ),
    ).toBe("42/false//");
  });
  it("renders repeated placeholders without interpreting inserted braces", () => {
    const rendered = renderWorkspacePromptTemplate(
      template("Hello {{name}} {{name}} {{body}}"),
      ["name", "body"],
      ["name", "body"],
      { name: "Pivan", body: "literal {{notASecondPass}}" },
    );

    expect(rendered).toBe("Hello Pivan Pivan literal {{notASecondPass}}");
  });

  it("rejects unknown placeholders and unexpected values", () => {
    expect(() =>
      renderWorkspacePromptTemplate(template("Hello {{unknown}}"), ["name"], ["name"], {
        name: "Pivan",
      }),
    ).toThrow(/unknown placeholder/);

    expect(() =>
      renderWorkspacePromptTemplate(template("Hello {{name}}"), ["name"], ["name"], {
        name: "Pivan",
        extra: "nope",
      }),
    ).toThrow(/unexpected supplied value/);
  });

  it("rejects missing required placeholders and unresolved syntax", () => {
    expect(() =>
      renderWorkspacePromptTemplate(template("Hello {{name}}"), ["name"], ["name", "body"], {
        name: "Pivan",
      }),
    ).toThrow(/missing required value/);

    expect(() =>
      renderWorkspacePromptTemplate(template("Hello"), ["name"], ["name"], { name: "Pivan" }),
    ).toThrow(/required placeholder .* is not present/);

    expect(() =>
      renderWorkspacePromptTemplate(template("Hello {{ name"), ["name"], [], { name: "Pivan" }),
    ).toThrow(/unresolved placeholder syntax/);
  });
});
