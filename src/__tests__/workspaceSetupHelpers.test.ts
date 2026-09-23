import { describe, expect, it } from "vitest";
import {
  formatCommand,
  joinPath,
  lastPathSegment,
  parentPath,
  repositoryNameFromRemote,
} from "../features/onboarding/domain/workspaceSetupHelpers";

describe("workspace setup helpers", () => {
  it("formats command arguments with the established space-quoting behavior", () => {
    expect(formatCommand(["git", "clone", "git@example.com:team/repo.git", "/tmp/my repo"])).toBe(
      'git clone git@example.com:team/repo.git "/tmp/my repo"',
    );
  });

  it("derives path segments and joined paths across supported separators", () => {
    expect(lastPathSegment("/Users/dev/pivan-workspace/")).toBe("pivan-workspace");
    expect(lastPathSegment("C:\\Users\\dev\\pivan-workspace")).toBe("pivan-workspace");
    expect(lastPathSegment(null)).toBe("pivan-workspace");
    expect(joinPath("/Users/dev/IdeaProjects/", "pivan-workspace")).toBe(
      "/Users/dev/IdeaProjects/pivan-workspace",
    );
    expect(parentPath("C:\\Users\\dev\\pivan-workspace\\")).toBe("C:\\Users\\dev");
  });

  it("accepts supported Git remote forms and sanitizes repository names", () => {
    expect(repositoryNameFromRemote("git@github.com:OWNER/pivan-workspace.git")).toBe(
      "pivan-workspace",
    );
    expect(repositoryNameFromRemote("https://gitlab.example/acme/operator_space.git")).toBe(
      "operator_space",
    );
    expect(repositoryNameFromRemote("ssh://git@git.example/team/.repo.git")).toBe("repo");
    expect(repositoryNameFromRemote("git@github.com:OWNER/repo///")).toBe("repo");
  });

  it("rejects malformed, ambiguous, and credential-bearing remotes", () => {
    expect(repositoryNameFromRemote("")).toBeNull();
    expect(repositoryNameFromRemote("https://user:token@github.com/OWNER/repo.git")).toBeNull();
    expect(repositoryNameFromRemote("https://github.com/OWNER/repo.git?token=1")).toBeNull();
    expect(repositoryNameFromRemote("git@github.com:OWNER/..git")).toBeNull();
    expect(repositoryNameFromRemote("not-a-remote")).toBeNull();
  });
});
