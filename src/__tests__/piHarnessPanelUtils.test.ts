import { describe, it, expect } from "vitest";
import {
  truncateJson,
  formatToolInput,
  routePiCommand,
  getToolDisplayInfo,
  formatToolResultMeta,
} from "../shared/pi";
import { parseStreamingToolArgs } from "../lib/piStreamingToolArgs";

const extractStreamingPreview = (argsJson: string) => parseStreamingToolArgs("", argsJson).preview;

describe("truncateJson", () => {
  it("returns short strings unchanged", () => {
    expect(truncateJson("hello")).toBe("hello");
  });

  it("truncates long strings at default 80 chars", () => {
    const long = "a".repeat(100);
    expect(truncateJson(long)).toBe("a".repeat(80) + "...");
  });

  it("accepts custom maxLen", () => {
    const long = "a".repeat(100);
    expect(truncateJson(long, 50)).toBe("a".repeat(50) + "...");
  });

  it("returns short objects unchanged", () => {
    expect(truncateJson({ a: 1 })).toBe('{"a":1}');
  });

  it("truncates long objects", () => {
    const obj = { key: "a".repeat(100) };
    const result = truncateJson(obj, 30);
    expect(result).toHaveLength(33); // 30 + "..."
    expect(result.endsWith("...")).toBe(true);
  });

  it("handles non-string scalars", () => {
    expect(truncateJson(123)).toBe("123");
    expect(truncateJson(true)).toBe("true");
  });
});

describe("formatToolInput", () => {
  it("extracts command from bash args", () => {
    expect(formatToolInput("bash", { command: "ls -la" })).toBe("ls -la");
  });

  it("extracts file_path from write args", () => {
    expect(formatToolInput("write", { file_path: "/foo/bar.ts" })).toBe("/foo/bar.ts");
  });

  it("extracts path from edit args", () => {
    expect(formatToolInput("edit", { path: "/foo/bar.ts" })).toBe("/foo/bar.ts");
  });

  it("extracts path from read args", () => {
    expect(formatToolInput("read", { path: "/foo/bar.ts" })).toBe("/foo/bar.ts");
  });

  it("extracts pattern from grep args", () => {
    expect(formatToolInput("grep", { pattern: "TODO" })).toBe("TODO");
  });

  it("returns empty string for unknown tool", () => {
    expect(formatToolInput("unknown_tool", { x: 1 })).toBe("");
  });

  it("returns empty string for null input", () => {
    expect(formatToolInput("bash", null)).toBe("");
  });

  it("returns empty string when field missing", () => {
    expect(formatToolInput("bash", {})).toBe("");
  });
});

describe("getToolDisplayInfo", () => {
  it("formats bash as a code-style command summary", () => {
    expect(getToolDisplayInfo("bash", { command: "npm test" })).toEqual({
      icon: "$",
      label: "Bash",
      detail: "npm test",
      detailKind: "code",
      className: "pi-tool-bash",
    });
  });

  it("formats read as a path summary", () => {
    expect(getToolDisplayInfo("read", { path: "src/App.tsx" })).toMatchObject({
      icon: "📖",
      label: "Read",
      detail: "src/App.tsx",
      detailKind: "path",
    });
  });

  it("falls back for unknown tools", () => {
    expect(getToolDisplayInfo("custom", { value: 1 })).toMatchObject({
      icon: "🔧",
      label: "custom",
      detailKind: "json",
      className: "pi-tool-custom",
    });
  });
});

describe("formatToolResultMeta", () => {
  it("formats line and character counts", () => {
    expect(formatToolResultMeta("a\nbc")).toBe("2 lines · 4 chars");
    expect(formatToolResultMeta("x")).toBe("1 line · 1 char");
    expect(formatToolResultMeta("")).toBe("0 lines · 0 chars");
  });
});

describe("extractStreamingPreview", () => {
  it("extracts content field from partial JSON", () => {
    expect(extractStreamingPreview('{"file_path":"/f.ts","content":"hello world"')).toBe(
      "hello world",
    );
  });

  it("unescapes newlines in content", () => {
    expect(extractStreamingPreview('{"content":"line1\\nline2"')).toBe("line1\nline2");
  });

  it("extracts command field from bash partial JSON", () => {
    expect(extractStreamingPreview('{"command":"sleep 5 && echo done"')).toBe(
      "sleep 5 && echo done",
    );
  });

  it("falls back to raw JSON for unrecognised fields", () => {
    expect(extractStreamingPreview('{"unknown":"val"')).toBe('{"unknown":"val"');
  });

  it("returns ... for empty input", () => {
    expect(extractStreamingPreview("")).toBe("...");
  });
});

// ── routePiCommand ──

describe("routePiCommand", () => {
  it("returns null for non-slash text", () => {
    expect(routePiCommand("hello")).toBeNull();
    expect(routePiCommand("")).toBeNull();
  });

  describe("/compact", () => {
    it("routes to rpc with compact and startCompacting", () => {
      const action = routePiCommand("/compact");
      expect(action?.type).toBe("rpc");
      if (action?.type === "rpc") {
        expect(action.json).toContain("compact");
        expect(action.startCompacting).toBe(true);
      }
    });
  });

  describe("unknown commands", () => {
    it("returns send-prompt for unknown slash command", () => {
      const action = routePiCommand("/unknown-command");
      expect(action?.type).toBe("send-prompt");
    });

    it("/session returns error (not supported in GUI)", () => {
      const action = routePiCommand("/session");
      expect(action?.type).toBe("error");
      if (action?.type === "error") {
        expect(action.message).toContain("not supported");
      }
    });
  });

  describe("/name", () => {
    it("returns error usage when no name provided", () => {
      const action = routePiCommand("/name");
      expect(action?.type).toBe("error");
      if (action?.type === "error") {
        expect(action.message).toContain("Usage");
      }
    });

    it("returns error when only whitespace name", () => {
      const action = routePiCommand("/name   ");
      expect(action?.type).toBe("error");
    });

    it("routes to rename without requiring a local tab callback", () => {
      const action = routePiCommand("/name mysession");
      expect(action?.type).toBe("rename");
      if (action?.type === "rename") {
        expect(action.name).toBe("mysession");
      }
    });

    it("routes to rename with the new name", () => {
      const action = routePiCommand("/name my-session");
      expect(action?.type).toBe("rename");
      if (action?.type === "rename") {
        expect(action.name).toBe("my-session");
      }
    });

    it("handles multi-word session names", () => {
      const action = routePiCommand("/name My Cool Session");
      expect(action?.type).toBe("rename");
      if (action?.type === "rename") {
        expect(action.name).toBe("My Cool Session");
      }
    });
  });

  describe("/model", () => {
    it("routes to rpc with get_available_models", () => {
      const action = routePiCommand("/model");
      expect(action?.type).toBe("rpc");
      if (action?.type === "rpc") {
        expect(action.json).toContain("get_available_models");
      }
    });
  });

  describe("/resume", () => {
    it("routes to rpc with list_sessions", () => {
      const action = routePiCommand("/resume");
      expect(action?.type).toBe("rpc");
      if (action?.type === "rpc") {
        expect(action.json).toContain("list_sessions");
      }
    });
  });

  describe("/new", () => {
    it("routes /new to rpc with new_session", () => {
      const action = routePiCommand("/new");
      expect(action?.type).toBe("rpc");
      if (action?.type === "rpc") {
        expect(action.json).toContain("new_session");
      }
    });

    it("routes /new-session to rpc with new_session", () => {
      const action = routePiCommand("/new-session");
      expect(action?.type).toBe("rpc");
      if (action?.type === "rpc") {
        expect(action.json).toContain("new_session");
      }
    });
  });

  describe("/help", () => {
    it("returns ignore", () => {
      expect(routePiCommand("/help")?.type).toBe("ignore");
    });
  });

  describe("/settings", () => {
    it("routes to show-settings", () => {
      expect(routePiCommand("/settings")?.type).toBe("show-settings");
    });
  });

  describe("/fork", () => {
    it("routes to rpc with get_session_tree", () => {
      const action = routePiCommand("/fork");
      expect(action?.type).toBe("rpc");
      if (action?.type === "rpc") {
        expect(action.json).toContain("get_session_tree");
      }
    });
  });
});
