/**
 * Bug-cluster regression tests for pure utility functions.
 *
 * Covers: routePiCommand, buildEditDiffModels, mergeCommands
 * (Pi RPC-native cockpit activation is covered in harnessThunks.test.ts)
 */
import { describe, it, expect } from "vitest";
import {
  routePiCommand,
  buildEditDiffModels,
  mergeCommands,
  truncateJson,
  formatToolInput,
} from "../shared/pi";
import { parseStreamingToolArgs } from "../lib/piStreamingToolArgs";

const extractStreamingPreview = (argsJson: string) => parseStreamingToolArgs("", argsJson).preview;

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
      const result = routePiCommand("/name my session");
      expect(result?.type).toBe("rename");
      expect((result as { name: string }).name).toBe("my session");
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
    it("/login opens the GUI Pi auth flow", () => {
      const result = routePiCommand("/login");
      expect(result).toEqual({ type: "auth-login" });
    });

    it("/login <provider> carries a safe provider reference", () => {
      const result = routePiCommand("/login anthropic");
      expect(result).toEqual({ type: "auth-login", providerRef: "anthropic" });
    });

    it("/logout opens the GUI Pi auth flow", () => {
      const result = routePiCommand("/logout");
      expect(result).toEqual({ type: "auth-logout" });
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
// buildEditDiffModels — derive Monaco inputs from edit tool args
// ---------------------------------------------------------------------------

describe("buildEditDiffModels", () => {
  it("maps single edit old/new text into original/modified", () => {
    const result = buildEditDiffModels({
      edits: [{ oldText: "line A", newText: "line B" }],
    });
    expect(result.original).toBe("line A");
    expect(result.modified).toBe("line B");
  });

  it("returns empty strings when edits are missing", () => {
    const result = buildEditDiffModels({ path: "/tmp/x.ts" });
    expect(result.original).toBe("");
    expect(result.modified).toBe("");
  });

  it("adds stable separators when multiple edits are present", () => {
    const result = buildEditDiffModels({
      edits: [
        { oldText: "first old", newText: "first new" },
        { oldText: "second old", newText: "second new" },
      ],
    });
    expect(result.original).toContain("── edit 1");
    expect(result.original).toContain("first old");
    expect(result.original).toContain("── edit 2");
    expect(result.modified).toContain("first new");
    expect(result.modified).toContain("second new");
  });

  it("preserves empty-side additions/removals", () => {
    const addition = buildEditDiffModels({ edits: [{ oldText: "", newText: "added" }] });
    expect(addition.original).toBe("");
    expect(addition.modified).toBe("added");

    const removal = buildEditDiffModels({ edits: [{ oldText: "removed", newText: "" }] });
    expect(removal.original).toBe("removed");
    expect(removal.modified).toBe("");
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

// ---------------------------------------------------------------------------
// mergeCommands — deterministic command merge from 3 sources
// ---------------------------------------------------------------------------

describe("mergeCommands", () => {
  const builtins = [
    { name: "compact", description: "Compact", source: "builtin" },
    { name: "fork", description: "Fork", source: "builtin" },
    { name: "model", description: "Model", source: "builtin" },
  ];

  it("returns builtins-only when rpc and workspace commands are empty", () => {
    const result = mergeCommands(builtins, [], []);
    expect(result).toHaveLength(3);
    expect(result.map((c) => c.name)).toEqual(["compact", "fork", "model"]);
  });

  it("merges rpc commands alongside builtins", () => {
    const rpc = [{ name: "browse", description: "Browse", source: "rpc" }];
    const result = mergeCommands(builtins, rpc, []);
    expect(result).toHaveLength(4);
    expect(result.map((c) => c.name)).toEqual(["browse", "compact", "fork", "model"]);
  });

  it("rpc command overrides builtin with same name", () => {
    const rpc = [{ name: "fork", description: "Override", source: "rpc" }];
    const result = mergeCommands(builtins, rpc, []);
    expect(result).toHaveLength(3);
    const fork = result.find((c) => c.name === "fork");
    expect(fork?.source).toBe("rpc");
    expect(fork?.description).toBe("Override");
  });

  it("agent command docs are included and override builtins", () => {
    const agent = [{ name: "compact", description: "Agent compact", source: "agent-command" }];
    const result = mergeCommands(builtins, [], agent);
    expect(result).toHaveLength(3);
    const compact = result.find((c) => c.name === "compact");
    expect(compact?.source).toBe("agent-command");
  });

  it("produces same result regardless of parameter order", () => {
    // Simulates agent-commands arriving before vs after get_commands
    const rpc = [{ name: "browse", description: "Browse", source: "rpc" }];
    const agent = [{ name: "audit", description: "Audit", source: "agent-command" }];
    // The function signature order is fixed; the "order" test verifies that
    // swapping which source has a given name doesn't change the merge result.
    const result1 = mergeCommands(builtins, rpc, agent);
    const result2 = mergeCommands(builtins, agent, rpc);
    // Same set of names regardless of rpc vs agent-command placement
    const names1 = result1.map((c) => c.name).sort();
    const names2 = result2.map((c) => c.name).sort();
    expect(names1).toEqual(names2);
  });

  it.each(["agent-command", "claude-command"])(
    "uses generic workspace priority for retained same-name %s docs without mutating them",
    (source) => {
      const native = {
        name: "rh-hygiene",
        description: "Audit; approval required",
        source: "prompt",
      };
      const legacy = { name: "rh-hygiene", description: "Customized cleanup", source };
      const before = { ...legacy };
      const result = mergeCommands(builtins, [native], [legacy]);
      expect(result.filter((command) => command.name === legacy.name)).toEqual([legacy]);
      expect(legacy).toEqual(before);
    },
  );

  it("retains independent hygiene docs with no app-owned native prompt", () => {
    const legacy = { name: "rh-hygiene", description: "Legacy", source: "agent-command" };
    expect(mergeCommands(builtins, [], [legacy])).toContainEqual(legacy);
  });

  it("keeps existing workspace priority for unrelated native prompts", () => {
    const native = { name: "custom", description: "Native", source: "prompt" };
    const legacy = { name: "custom", description: "Workspace", source: "agent-command" };
    expect(mergeCommands(builtins, [native], [legacy])).toContainEqual(legacy);
  });

  it("sorts output alphabetically", () => {
    const rpc = [{ name: "zzz", description: "z", source: "rpc" }];
    const agent = [{ name: "aaa", description: "a", source: "agent-command" }];
    const result = mergeCommands(builtins, rpc, agent);
    const names = result.map((c) => c.name);
    expect(names[0]).toBe("aaa");
    expect(names[names.length - 1]).toBe("zzz");
  });
});
