import { describe, it, expect } from "vitest";
import {
  isExternalUrl,
  resolveMarkdownPath,
  dirnamePath,
  normalizeNewFileName,
  isNewGitStatus,
  buildTabId,
  inferLanguage,
  isTextPreviewPath,
} from "../parsers/path-helpers";

// ═══════════════════════════════════════════════════════════════════
// isExternalUrl
// ═══════════════════════════════════════════════════════════════════

describe("isExternalUrl", () => {
  it("flags http URLs", () => {
    expect(isExternalUrl("http://example.com")).toBe(true);
  });

  it("flags https URLs", () => {
    expect(isExternalUrl("https://github.com/user/repo")).toBe(true);
  });

  it("rejects relative paths", () => {
    expect(isExternalUrl("./file.md")).toBe(false);
  });

  it("rejects absolute paths", () => {
    expect(isExternalUrl("/ws/file.md")).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════
// resolveMarkdownPath — exercises normalizePath internally
// ═══════════════════════════════════════════════════════════════════

describe("resolveMarkdownPath", () => {
  it("collapses .. segments in relative path", () => {
    // from /ws/docs/guide.md, ../images/pic.png → /ws/images/pic.png
    expect(resolveMarkdownPath("/ws/docs/guide.md", "../images/pic.png")).toBe(
      "/ws/images/pic.png",
    );
  });

  it("collapses .. segments to workspace root", () => {
    // from /ws/epics/E0007/T0001/plan.md, ../../.. goes up 3 → /ws/epics/
    expect(resolveMarkdownPath("/ws/epics/E0007/T0001/plan.md", "../../../README.md")).toBe(
      "/ws/README.md",
    );
  });

  it("resolves absolute target path with normalization", () => {
    expect(resolveMarkdownPath("/ws/any.md", "/ws/docs//guide.md")).toBe("/ws/docs/guide.md");
  });

  it("handles single dot segment", () => {
    expect(resolveMarkdownPath("/ws/folder/file.md", "./other.md")).toBe("/ws/folder/other.md");
  });

  it("handles empty segments (multiple slashes)", () => {
    expect(resolveMarkdownPath("/ws/folder//file.md", "./other.md")).toBe("/ws/folder/other.md");
  });

  it("strips hash fragments", () => {
    expect(resolveMarkdownPath("/ws/file.md", "./other.md#section")).toBe("/ws/other.md");
  });

  it("strips query strings", () => {
    expect(resolveMarkdownPath("/ws/file.md", "./other.md?v=2")).toBe("/ws/other.md");
  });

  it("returns empty string for empty target", () => {
    expect(resolveMarkdownPath("/ws/file.md", "")).toBe("");
  });

  it("returns null for null target", () => {
    expect(resolveMarkdownPath("/ws/file.md", null)).toBeNull();
  });

  it("returns null for undefined target", () => {
    expect(resolveMarkdownPath("/ws/file.md", undefined)).toBeNull();
  });

  it("returns anchor-only target as-is", () => {
    expect(resolveMarkdownPath("/ws/file.md", "#section")).toBe("#section");
  });

  it("returns external URL as-is", () => {
    expect(resolveMarkdownPath("/ws/file.md", "https://example.com/img.png")).toBe(
      "https://example.com/img.png",
    );
  });

  it("returns empty string for whitespace-only", () => {
    expect(resolveMarkdownPath("/ws/file.md", "   ")).toBe("");
  });
});

// ═══════════════════════════════════════════════════════════════════
// dirnamePath
// ═══════════════════════════════════════════════════════════════════

describe("dirnamePath", () => {
  it("returns parent directory for multi-segment path", () => {
    expect(dirnamePath("/ws/docs/guide.md")).toBe("/ws/docs");
  });
});

// ═══════════════════════════════════════════════════════════════════
// normalizeNewFileName
// ═══════════════════════════════════════════════════════════════════

describe("normalizeNewFileName", () => {
  it("appends .md when missing", () => {
    expect(normalizeNewFileName("readme", "md")).toBe("readme.md");
  });

  it("keeps existing .md extension", () => {
    expect(normalizeNewFileName("readme.md", "md")).toBe("readme.md");
  });

  it("handles .txt extension", () => {
    expect(normalizeNewFileName("notes", "txt")).toBe("notes.txt");
  });

  it("returns null for empty name", () => {
    expect(normalizeNewFileName("", "md")).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════
// isNewGitStatus
// ═══════════════════════════════════════════════════════════════════

describe("isNewGitStatus", () => {
  it("flags untracked files (??)", () => {
    expect(isNewGitStatus("??")).toBe(true);
  });

  it("flags added files (A)", () => {
    expect(isNewGitStatus("A ")).toBe(true);
  });

  it("rejects modified files (M)", () => {
    expect(isNewGitStatus("M ")).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════
// buildTabId / inferLanguage
// ═══════════════════════════════════════════════════════════════════

describe("buildTabId", () => {
  it("combines kind and path", () => {
    expect(buildTabId("/ws/file.md", "project-file")).toBe("project-file:/ws/file.md");
  });
});

describe("isTextPreviewPath", () => {
  it("treats JSON and JSONL files as internal text previews", () => {
    expect(isTextPreviewPath("/ws/config.json")).toBe(true);
    expect(isTextPreviewPath("/ws/local-ci-history/2026-07-21.jsonl")).toBe(true);
    expect(isTextPreviewPath("/ws/local-ci-history/2026-07-21.JSONL")).toBe(true);
  });
});

describe("inferLanguage", () => {
  it("infers markdown", () => {
    expect(inferLanguage("/ws/file.md")).toBe("markdown");
  });

  it("infers typescript for .tsx", () => {
    expect(inferLanguage("/ws/App.tsx")).toBe("typescript");
  });

  it("infers json and jsonl as json", () => {
    expect(inferLanguage("/ws/config.json")).toBe("json");
    expect(inferLanguage("/ws/local-ci-history/2026-07-21.jsonl")).toBe("json");
  });

  it("infers practical syntax-highlight languages for common code/config files", () => {
    expect(inferLanguage("/ws/script.sh")).toBe("shell");
    expect(inferLanguage("/ws/query.sql")).toBe("sql");
    expect(inferLanguage("/ws/server.go")).toBe("go");
    expect(inferLanguage("/ws/settings.toml")).toBe("toml");
    expect(inferLanguage("/ws/styles.scss")).toBe("css");
  });

  it("defaults to plaintext", () => {
    expect(inferLanguage("/ws/unknown.xyz")).toBe("plaintext");
  });
});
