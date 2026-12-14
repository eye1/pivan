import { describe, expect, it } from "vitest";
import { parseStreamingToolArgs } from "../features/session-interaction/domain/piStreamingToolArgs";

const extractStreamingPreview = (argsJson: string) => parseStreamingToolArgs("", argsJson).preview;

describe("parseStreamingToolArgs", () => {
  it("extracts bash commands from complete JSON", () => {
    expect(parseStreamingToolArgs("bash", '{"command":"npm test"}')).toMatchObject({
      kind: "bash",
      command: "npm test",
      preview: "npm test",
    });
  });

  it("extracts bash commands from incomplete JSON", () => {
    expect(parseStreamingToolArgs("bash", '{"command":"sleep 5 && echo done')).toMatchObject({
      kind: "bash",
      command: "sleep 5 && echo done",
    });
  });

  it("extracts write path and content from complete JSON", () => {
    expect(
      parseStreamingToolArgs("write", '{"path":"src/file.ts","content":"line1\\nline2"}'),
    ).toMatchObject({
      kind: "write",
      path: "src/file.ts",
      content: "line1\nline2",
      preview: "line1\nline2",
    });
  });

  it("extracts write path and content from incomplete JSON", () => {
    expect(
      parseStreamingToolArgs("write", '{"file_path":"src/file.ts","content":"line1\\nline2'),
    ).toMatchObject({
      kind: "write",
      path: "src/file.ts",
      content: "line1\nline2",
    });
  });

  it("normalizes edit arrays from complete JSON", () => {
    const summary = parseStreamingToolArgs(
      "edit",
      '{"path":"src/file.ts","edits":[{"oldText":"old","newText":"new"},{"old_text":"a","new_text":"b"}]}',
    );

    expect(summary.kind).toBe("edit");
    expect(summary.path).toBe("src/file.ts");
    expect(summary.edits).toEqual([
      { oldText: "old", newText: "new" },
      { oldText: "a", newText: "b" },
    ]);
  });

  it("extracts edit replacements from incomplete JSON", () => {
    const summary = parseStreamingToolArgs(
      "edit",
      '{"path":"src/file.ts","edits":[{"oldText":"old","newText":"new',
    );

    expect(summary).toMatchObject({ kind: "edit", path: "src/file.ts" });
    expect(summary.edits).toEqual([{ oldText: "old", newText: "new" }]);
  });

  it("extracts read paths", () => {
    expect(parseStreamingToolArgs("read", '{"path":"README.md"')).toMatchObject({
      kind: "read",
      path: "README.md",
      preview: "README.md",
    });
  });

  it("falls back to raw preview when no known fields exist", () => {
    expect(parseStreamingToolArgs("unknown", '{"unknown":"value"')).toMatchObject({
      kind: "fallback",
      preview: '{"unknown":"value"',
    });
  });

  it("keeps plain preview helper behavior", () => {
    expect(extractStreamingPreview('{"content":"hello')).toBe("hello");
    expect(extractStreamingPreview('{"command":"npm test')).toBe("npm test");
    expect(extractStreamingPreview("")).toBe("...");
  });
});
