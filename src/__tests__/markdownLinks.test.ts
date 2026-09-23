import { describe, expect, it } from "vitest";
import { resolveMarkdownLinkTarget } from "../features/editor/domain/markdownLinks";

describe("resolveMarkdownLinkTarget", () => {
  it("classifies external http links", () => {
    expect(resolveMarkdownLinkTarget("/ws/__pi_rpc_activity__.md", "https://example.com")).toEqual({
      type: "external",
      href: "https://example.com",
    });
  });

  it("resolves workspace-relative Pi activity links from the workspace root", () => {
    expect(
      resolveMarkdownLinkTarget("/ws/__pi_rpc_activity__.md", "repos/repohub-gui/README.md"),
    ).toEqual({
      type: "workspace",
      path: "/ws/repos/repohub-gui/README.md",
    });
  });

  it("converts file URLs into workspace paths", () => {
    expect(
      resolveMarkdownLinkTarget(
        "/ws/__pi_rpc_activity__.md",
        "file:///Users/eyeone/IdeaProjects/pivan-workspace/README.md",
      ),
    ).toEqual({
      type: "workspace",
      path: "/Users/eyeone/IdeaProjects/pivan-workspace/README.md",
    });
  });

  it("keeps unsafe protocols inert", () => {
    expect(resolveMarkdownLinkTarget("/ws/__pi_rpc_activity__.md", "javascript:alert(1)")).toEqual({
      type: "unsupported",
      href: "javascript:alert(1)",
    });
  });

  it("ignores empty and hash-only links", () => {
    expect(resolveMarkdownLinkTarget("/ws/__pi_rpc_activity__.md", "#details")).toEqual({
      type: "ignore",
    });
    expect(resolveMarkdownLinkTarget("/ws/__pi_rpc_activity__.md", "   ")).toEqual({
      type: "ignore",
    });
  });
});
