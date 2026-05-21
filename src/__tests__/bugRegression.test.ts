/**
 * Bug-cluster regression tests for pure utility functions.
 *
 * Covers: routePiCommand, isDiffContent, parseEditDiff
 * (planHarnessEvent is already extensively covered in harnessEventPlanner.test.ts)
 */
import { describe, it, expect, vi } from "vitest";
import {
  routePiCommand,
  isDiffContent,
  parseEditDiff,
  truncateJson,
  formatToolInput,
  extractStreamingPreview,
} from "../lib/pi";
import type { PiCommandAction } from "../lib/pi";

// ---------------------------------------------------------------------------
// routePiCommand — all known commands + edge cases
// ---------------------------------------------------------------------------

describe("routePiCommand", () => {
  it("returns null for non-slash text", () => {
    expect(routePiCommand("hello")).toBeNull();
    expect(routePiCommand("")).toBeNull();
    expect(routePiCommand("  not a command")).toBeNull();
  });

  describe("/model", () => {
    it("returns get_available_models RPC action", () => {
      const result = routePiCommand("/model");
      expect(result?.type).toBe("rpc");
      expect(JSON.parse((result as { json: string }).json)).toEqual({
        type: "get_available_models",
      });
    });

    it("works with extra args", () => {
      const result = routePiCommand("/model something");
      expect(result?.type).toBe("rpc");
    });
  });

  describe("/help", () => {
    it("returns ignore", () => {
      expect(routePiCommand("/help")?.type).toBe("ignore");
    });
  });

  describe("/compact", () => {
    it("returns compact RPC with startCompacting flag", () => {
      const result = routePiCommand("/compact");
      expect(result?.type).toBe("rpc");
      expect(JSON.parse((result as { json: string }).json)).toEqual({ type: "compact" });
      expect((result as { startCompacting?: boolean }).startCompacting).toBe(true);
    });
  });

  describe("/new and /new-session", () => {
    it("/new returns new_session with lockInput", () => {
      const result = routePiCommand("/new");
      expect(result?.type).toBe("rpc");
      expect(JSON.parse((result as { json: string }).json)).toEqual({ type: "new_session" });
      expect((result as { lockInput?: boolean }).lockInput).toBe(true);
    });

    it("/new-session is an alias for /new", () => {
      const result = routePiCommand("/new-session");
      expect(result?.type).toBe("rpc");
      expect(JSON.parse((result as { json: string }).json)).toEqual({ type: "new_session" });
    });
  });

  describe("/fork", () => {
    it("returns get_session_tree RPC", () => {
      const result = routePiCommand("/fork");
      expect(result?.type).toBe("rpc");
      expect(JSON.parse((result as { json: string }).json)).toEqual({ type: "get_session_tree" });
    });
  });

  describe("/tree", () => {
    it("returns error — not supported in GUI mode", () => {
      const result = routePiCommand("/tree");
      expect(result?.type).toBe("error");
      expect((result as { message: string }).message).toContain("not supported");
    });
  });

  describe("/clone", () => {
    it("returns error — CLI mode only", () => {
      const result = routePiCommand("/clone");
      expect(result?.type).toBe("error");
      expect((result as { message: string }).message).toContain("CLI mode");
    });
  });

  describe("/resume", () => {
    it("returns list_sessions RPC", () => {
      const result = routePiCommand("/resume");
      expect(result?.type).toBe("rpc");
      expect(JSON.parse((result as { json: string }).json)).toEqual({ type: "list_sessions" });
    });
  });

  describe("/settings", () => {
    it("returns show-settings action", () => {
      expect(routePiCommand("/settings")?.type).toBe("show-settings");
    });
  });

  describe("/reload", () => {
    it("returns error — not supported", () => {
      const result = routePiCommand("/reload");
      expect(result?.type).toBe("error");
      expect((result as { message: string }).message).toContain("not supported");
    });
  });

  describe("/name", () => {
    it("returns rename action with name", () => {
      const onRename = vi.fn();
      const result = routePiCommand("/name my session", onRename);
      expect(result?.type).toBe("rename");
      expect((result as { name: string }).name).toBe("my session");
      expect(onRename).not.toHaveBeenCalled(); // Only returns action, doesn't call
    });

    it("returns error when no name provided", () => {
      const result = routePiCommand("/name");
      expect(result?.type).toBe("error");
    });

    it("returns error when only whitespace after /name", () => {
      const result = routePiCommand("/name   ");
      expect(result?.type).toBe("error");
    });
  });

  describe("/session", () => {
    it("returns error — not supported in GUI mode", () => {
      const result = routePiCommand("/session");
      expect(result?.type).toBe("error");
      expect((result as { message: string }).message).toContain("not supported in GUI mode");
    });
  });

  describe("/login and /logout", () => {
    it("/login returns error — CLI mode only", () => {
      const result = routePiCommand("/login");
      expect(result?.type).toBe("error");
      expect((result as { message: string }).message).toContain("CLI mode");
    });

    it("/logout returns error — CLI mode only", () => {
      const result = routePiCommand("/logout");
      expect(result?.type).toBe("error");
      expect((result as { message: string }).message).toContain("CLI mode");
    });
  });

  describe("unknown commands", () => {
    it("falls back to send-prompt for unrecognized slash commands", () => {
      const result = routePiCommand("/unknown-thing");
      expect(result?.type).toBe("send-prompt");
    });

    it("/some-random-cmd falls back to send-prompt", () => {
      expect(routePiCommand("/analyze")?.type).toBe("send-prompt");
    });
  });

  describe("case insensitivity", () => {
    it("handles /MODEL (uppercase)", () => {
      const result = routePiCommand("/MODEL");
      expect(result?.type).toBe("rpc");
    });

    it("handles /Compact (mixed case)", () => {
      const result = routePiCommand("/Compact");
      expect(result?.type).toBe("rpc");
    });
  });
});

// ---------------------------------------------------------------------------
// isDiffContent — diff detection
// ---------------------------------------------------------------------------

describe("isDiffContent", () => {
  it("returns true for unified diff hunks", () => {
    const text = `@@ -1,5 +1,5 @@
 context line
-old line
+new line
 context line`;
    expect(isDiffContent(text)).toBe(true);
  });

  it("returns true for content with + and - numbered lines", () => {
    const text = `+1 added line
-2 removed line
 context`;
    expect(isDiffContent(text)).toBe(true);
  });

  it("returns false for single line with diff marker (minimum 2 lines required)", () => {
    expect(isDiffContent("+1  console.log('added')")).toBe(false);
  });

  it("returns false for plain text under 2 lines", () => {
    expect(isDiffContent("hello")).toBe(false);
  });

  it("returns false for plain text with no diff markers", () => {
    expect(isDiffContent("line one\nline two\nline three")).toBe(false);
  });

  it("returns true for content with @@ hunk headers", () => {
    // Even without +/- lines, @@ headers indicate a diff
    const text = "@@ -10,3 +10,4 @@\nsome context here";
    expect(isDiffContent(text)).toBe(true);
  });

  it("detects real pi edit diff output", () => {
    const text = `  1  unchanged line
-  2  old version of the line
+  2  new version of the line
  3  another unchanged line`;
    expect(isDiffContent(text)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// parseEditDiff — diff parsing
// ---------------------------------------------------------------------------

describe("parseEditDiff", () => {
  it("separates removed lines into original and added lines into modified", () => {
    const diff = `-  line A
+  line B
   context`;
    const result = parseEditDiff(diff);
    expect(result.original).toBe("line A\ncontext");
    expect(result.modified).toBe("line B\ncontext");
  });

  it("preserves context lines in both original and modified", () => {
    const diff = `  context 1
   context 2
-  removed
+  added`;
    const result = parseEditDiff(diff);
    expect(result.original).toBe("context 1\ncontext 2\nremoved");
    expect(result.modified).toBe("context 1\ncontext 2\nadded");
  });

  it("handles empty diff", () => {
    const result = parseEditDiff("");
    expect(result.original).toBe("");
    expect(result.modified).toBe("");
  });

  it("handles diff with only context lines (no changes)", () => {
    const diff = "  line 1\n  line 2\n  line 3";
    const result = parseEditDiff(diff);
    expect(result.original).toBe("line 1\nline 2\nline 3");
    expect(result.modified).toBe("line 1\nline 2\nline 3");
  });

  it("handles diff with only additions", () => {
    const diff = "  context\n+  new line";
    const result = parseEditDiff(diff);
    expect(result.original).toBe("context");
    expect(result.modified).toBe("context\nnew line");
  });

  it("handles diff with only removals", () => {
    const diff = "  context\n-  old line";
    const result = parseEditDiff(diff);
    expect(result.original).toBe("context\nold line");
    expect(result.modified).toBe("context");
  });

  it("handles lines without the expected space/prefix pattern", () => {
    const diff = "this line has no prefix\n  valid context\n+  added line";
    const result = parseEditDiff(diff);
    expect(result.original).toBe("this line has no prefix\nvalid context");
    expect(result.modified).toBe("this line has no prefix\nvalid context\nadded line");
  });
});

// ---------------------------------------------------------------------------
// truncateJson — string/JSON truncation
// ---------------------------------------------------------------------------

describe("truncateJson", () => {
  it("returns string as-is when under maxLen", () => {
    expect(truncateJson("short")).toBe("short");
  });

  it("truncates long strings with ellipsis", () => {
    const result = truncateJson("a".repeat(100), 80);
    expect(result).toHaveLength(83); // 80 + "..."
    expect(result.endsWith("...")).toBe(true);
  });

  it("stringifies non-string values", () => {
    expect(truncateJson(42)).toBe("42");
    expect(truncateJson({ a: 1 })).toBe('{"a":1}');
  });
});

// ---------------------------------------------------------------------------
// formatToolInput — human-readable tool call summary
// ---------------------------------------------------------------------------

describe("formatToolInput", () => {
  it("extracts command from bash tool", () => {
    expect(formatToolInput("bash", { command: "ls -la" })).toBe("ls -la");
  });

  it("extracts path from write tool", () => {
    expect(formatToolInput("write", { file_path: "/tmp/file.txt" })).toBe("/tmp/file.txt");
    expect(formatToolInput("write", { path: "/tmp/file2.txt" })).toBe("/tmp/file2.txt");
  });

  it("extracts path from edit tool", () => {
    expect(formatToolInput("edit", { file_path: "/tmp/file.txt" })).toBe("/tmp/file.txt");
  });

  it("extracts path from read tool", () => {
    expect(formatToolInput("read", { path: "/tmp/file.txt" })).toBe("/tmp/file.txt");
    expect(formatToolInput("read", { file_path: "/tmp/file.txt" })).toBe("/tmp/file.txt");
  });

  it("extracts pattern from grep tool", () => {
    expect(formatToolInput("grep", { pattern: "TODO" })).toBe("TODO");
  });

  it("extracts description from task tool", () => {
    expect(formatToolInput("task", { description: "Fix the bug" })).toBe("Fix the bug");
    expect(formatToolInput("task", { prompt: "Do something" })).toBe("Do something");
  });

  it("returns empty string for null/undefined args", () => {
    expect(formatToolInput("bash", null)).toBe("");
    expect(formatToolInput("bash", undefined)).toBe("");
  });

  it("returns empty string for unknown tool", () => {
    expect(formatToolInput("unknown", { anything: "here" })).toBe("");
  });
});

// ---------------------------------------------------------------------------
// extractStreamingPreview — partial args preview
// ---------------------------------------------------------------------------

describe("extractStreamingPreview", () => {
  it("returns ... for empty input", () => {
    expect(extractStreamingPreview("")).toBe("...");
  });

  it("extracts content field from partial JSON", () => {
    const preview = extractStreamingPreview('{"content": "hello world');
    expect(preview).toBe("hello world");
  });

  it("extracts command field from partial JSON", () => {
    const preview = extractStreamingPreview('{"command": "npm test');
    expect(preview).toBe("npm test");
  });

  it("returns raw accumulated JSON as fallback", () => {
    const preview = extractStreamingPreview('{"unknown": 42}');
    expect(preview).toBe('{"unknown": 42}');
  });

  it("handles escape sequences in content", () => {
    const preview = extractStreamingPreview('{"content": "line1\\nline2');
    expect(preview).toBe("line1\nline2");
  });
});
