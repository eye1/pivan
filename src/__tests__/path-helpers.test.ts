import { describe, it, expect } from "vitest";
import {
  isExternalUrl,
  normalizePath,
  resolveMarkdownPath,
  dirnamePath,
  normalizeNewFileName,
  isNewGitStatus,
  buildTabId,
  inferLanguage,
} from "../parsers/path-helpers";

// ---------------------------------------------------------------------------
// isExternalUrl
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// normalizePath
// ---------------------------------------------------------------------------

describe("normalizePath", () => {
  it("collapses double slashes", () => {
    expect(normalizePath("/a//b/c")).toBe("/a/b/c");
  });

  it("resolves '..' segments", () => {
    expect(normalizePath("/a/b/../c")).toBe("/a/c");
  });

  it("removes '.' segments", () => {
    expect(normalizePath("/a/./b/./c")).toBe("/a/b/c");
  });

  it("preserves leading slash for absolute paths", () => {
    expect(normalizePath("/a/b")).toBe("/a/b");
  });

  it("returns empty string for root-only path", () => {
    expect(normalizePath("/")).toBe("/");
  });

  it("handles relative path with '..'", () => {
    expect(normalizePath("a/b/../c")).toBe("a/c");
  });
});

// ---------------------------------------------------------------------------
// resolveMarkdownPath
// ---------------------------------------------------------------------------

describe("resolveMarkdownPath", () => {
  it("returns null for empty target", () => {
    expect(resolveMarkdownPath("/ws/readme.md", null)).toBeNull();
  });

  it("returns anchor target as-is (not null)", () => {
    expect(resolveMarkdownPath("/ws/readme.md", "#section")).toBe("#section");
  });

  it("returns external URL as-is", () => {
    expect(resolveMarkdownPath("/ws/readme.md", "https://example.com")).toBe("https://example.com");
  });

  it("resolves relative markdown link", () => {
    const result = resolveMarkdownPath("/ws/docs/readme.md", "other.md");
    expect(result).toBe("/ws/docs/other.md");
  });

  it("resolves absolute path link", () => {
    const result = resolveMarkdownPath("/ws/docs/readme.md", "/ws/README.md");
    expect(result).toBe("/ws/README.md");
  });
});

// ---------------------------------------------------------------------------
// dirnamePath
// ---------------------------------------------------------------------------

describe("dirnamePath", () => {
  it("returns parent directory of a file", () => {
    expect(dirnamePath("/ws/src/App.tsx")).toBe("/ws/src");
  });

  it("returns parent of nested path", () => {
    expect(dirnamePath("/a/b/c")).toBe("/a/b");
  });

  it("returns same path for single segment", () => {
    expect(dirnamePath("file.md")).toBe("file.md");
  });

  it("strips trailing slash", () => {
    expect(dirnamePath("/ws/src/")).toBe("/ws");
  });
});

// ---------------------------------------------------------------------------
// normalizeNewFileName
// ---------------------------------------------------------------------------

describe("normalizeNewFileName", () => {
  it("appends extension when missing", () => {
    expect(normalizeNewFileName("myfile", "md")).toBe("myfile.md");
  });

  it("keeps extension when already present", () => {
    expect(normalizeNewFileName("myfile.md", "md")).toBe("myfile.md");
  });

  it("returns null for empty string", () => {
    expect(normalizeNewFileName("", "md")).toBeNull();
  });

  it("returns null for null/undefined", () => {
    expect(normalizeNewFileName(null, "md")).toBeNull();
    expect(normalizeNewFileName(undefined, "md")).toBeNull();
  });

  it("trims whitespace", () => {
    expect(normalizeNewFileName("  hello  ", "txt")).toBe("hello.txt");
  });
});

// ---------------------------------------------------------------------------
// isNewGitStatus
// ---------------------------------------------------------------------------

describe("isNewGitStatus", () => {
  it("flags untracked status", () => {
    expect(isNewGitStatus("??")).toBe(true);
  });

  it("flags added status", () => {
    expect(isNewGitStatus("A")).toBe(true);
  });

  it("flags added + something status", () => {
    expect(isNewGitStatus("AM")).toBe(true);
  });

  it("rejects modified status", () => {
    expect(isNewGitStatus("M")).toBe(false);
  });

  it("rejects deleted status", () => {
    expect(isNewGitStatus("D")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// buildTabId
// ---------------------------------------------------------------------------

describe("buildTabId", () => {
  it("builds colon-separated id", () => {
    expect(buildTabId("/ws/src/file.ts", "project")).toBe("project:/ws/src/file.ts");
  });
});

// ---------------------------------------------------------------------------
// inferLanguage (additional extensions)
// ---------------------------------------------------------------------------

describe("inferLanguage additional extensions", () => {
  it("returns 'json' for .json files", () => {
    expect(inferLanguage("config.json")).toBe("json");
  });

  it("returns 'rust' for .rs files", () => {
    expect(inferLanguage("main.rs")).toBe("rust");
  });

  it("returns 'css' for .css files", () => {
    expect(inferLanguage("style.css")).toBe("css");
  });

  it("returns 'html' for .html files", () => {
    expect(inferLanguage("index.html")).toBe("html");
  });

  it("returns 'yaml' for .yml files", () => {
    expect(inferLanguage("config.yml")).toBe("yaml");
  });

  it("returns 'plaintext' for unknown extensions", () => {
    expect(inferLanguage("binary.bin")).toBe("plaintext");
  });
});
