// @vitest-environment node
import { describe, expect, it } from "vitest";
import { overrideToolPromptWording } from "../piExtensions/pivanToolPromptWording";

const readRule = "Use read to examine files instead of cat or sed.";
const editRule = "Use edit for targeted changes. Batch changes to one file in a single call.";
const writeRule = "Use write only for new files or complete rewrites.";

function fixture() {
  return {
    selectedTools: ["read", "bash", "edit", "write"],
    hiddenTools: ["other"],
    toolSnippets: { read: "Read file contents" },
    toolGuidelines: {
      read: [readRule],
      edit: ["Keep this first.", editRule, "Keep this last."],
      write: [writeRule],
      bash: ["Bash rule."],
      other: [readRule],
    },
  };
}

describe("Pivan tool prompt wording", () => {
  it("replaces only the exact guidelines in order without mutating its input", () => {
    const input = fixture();
    const { options, matched, missing } = overrideToolPromptWording(input);
    expect(options).toEqual({
      ...input,
      toolGuidelines: {
        read: [],
        edit: [
          "Keep this first.",
          "When using edit, batch changes to one file in a single call.",
          "Keep this last.",
        ],
        write: ["write creates or overwrites a whole file."],
        bash: ["Bash rule."],
        other: [readRule],
      },
    });
    expect(input).toEqual(fixture());
    expect(matched).toEqual(["read", "edit", "write"]);
    expect(missing).toEqual([]);
  });

  it("leaves already overridden options unchanged", () => {
    const { options } = overrideToolPromptWording(fixture());
    expect(overrideToolPromptWording(options)).toEqual({
      options,
      matched: [],
      missing: ["read", "edit", "write"],
    });
  });

  it("reports a missing tool and changed upstream wording without modifying either", () => {
    const input = { toolGuidelines: { edit: [editRule + " New suffix."], write: [writeRule] } };
    expect(overrideToolPromptWording(input)).toEqual({
      options: {
        toolGuidelines: {
          ...input.toolGuidelines,
          write: ["write creates or overwrites a whole file."],
        },
      },
      matched: ["write"],
      missing: ["read", "edit"],
    });
    expect(overrideToolPromptWording({})).toEqual({
      options: {},
      matched: [],
      missing: ["read", "edit", "write"],
    });
  });
});
