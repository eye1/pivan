import { describe, expect, it } from "vitest";
import {
  cloneTargetForDestination,
  cloneTargetForRemoteEdit,
  formatCommand,
  joinPath,
  lastPathSegment,
  parentPath,
  repositoryNameFromRemote,
} from "../features/onboarding/domain/workspaceSetupHelpers";

import {
  blockedSetupMessage,
  cloneReviewMessage,
  scaffoldReviewMessage,
  validationMessage,
} from "../features/onboarding/domain/setupMessages";

const remote = "https://gitlab.example/acme/operator-space.git";

describe("workspace setup helpers", () => {
  it.each([
    ["remote name", remote, "/default/workspace", "/picked/operator-space"],
    ["recommended name for invalid remote", "invalid", "/default/workspace", "/picked/workspace"],
    ["default with neither name", "", undefined, "/picked/pivan-workspace"],
  ] as const)("derives the clone destination from %s", (_name, remote, recommended, expected) => {
    expect(cloneTargetForDestination("/picked/", remote, recommended)).toBe(expected);
  });

  it.each([
    ["untouched target follows remote", remote, "/chosen/old", false, "/chosen/operator-space"],
    ["empty target uses recommended parent", remote, "", false, "/default/operator-space"],
    ["explicit edit is retained", remote, "/chosen/custom", true, null],
    ["invalid remote leaves target alone", "invalid", "/chosen/custom", false, null],
  ] as const)("handles remote edit: %s", (_name, remote, target, touched, expected) => {
    expect(cloneTargetForRemoteEdit(remote, target, "/default/workspace", touched)).toBe(expected);
  });

  it.each([
    [
      "valid folder",
      validationMessage,
      true,
      "Workspace markers look good. You can connect this folder.",
    ],
    [
      "invalid folder",
      validationMessage,
      false,
      "This folder is not a compatible Pivan workspace yet.",
    ],
    [
      "clone review accepted",
      cloneReviewMessage,
      true,
      "Review the command below, then confirm only if this target path is correct.",
    ],
    [
      "clone review rejected",
      cloneReviewMessage,
      false,
      "Clone target needs attention before git clone can run.",
    ],
    [
      "scaffold review accepted",
      scaffoldReviewMessage,
      true,
      "Review the scaffold summary, then confirm only if this empty destination is correct.",
    ],
    [
      "scaffold review rejected",
      scaffoldReviewMessage,
      false,
      "Scaffold destination needs attention before Pivan can create files.",
    ],
  ] as const)("selects the established message for %s", (_name, message, result, expected) => {
    expect(message(result)).toBe(expected);
  });

  it.each([
    ["uses the explicit gate summary", "GitHub access is blocked.", "GitHub access is blocked."],
    [
      "keeps the fallback for a gate without a summary",
      null,
      "Resolve required setup prerequisites before selecting, cloning, or creating a workspace.",
    ],
  ] as const)("%s", (_name, summary, expected) => {
    expect(blockedSetupMessage({ blocked: true, checking: false, reasons: [], summary })).toBe(
      expected,
    );
  });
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
