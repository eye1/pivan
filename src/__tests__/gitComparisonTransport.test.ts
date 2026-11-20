import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { observeGitComparison, observeLocalGitComparison } from "../services/git";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

it("preserves legacy full observation calls without supplying an optional part", async () => {
  await observeGitComparison("/repo", "main", true);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("observe_git_comparison", {
    root: "/repo",
    base: "main",
    refreshTarget: true,
  });
});

it("keeps branch-provider validation explicitly independent", async () => {
  await observeGitComparison("/repo", "main", true, "branch");
  expect(invoke).toHaveBeenCalledExactlyOnceWith("observe_git_comparison", {
    root: "/repo",
    base: "main",
    refreshTarget: true,
    part: "branch",
  });
});

it("requests local delivery without accidentally acquiring provider refresh authority", async () => {
  await observeLocalGitComparison("/repo", "main");
  expect(invoke).toHaveBeenCalledExactlyOnceWith("observe_git_comparison", {
    root: "/repo",
    base: "main",
    refreshTarget: false,
    part: "local",
  });
});

it("forwards the saved qualified base without rewriting the native payload", async () => {
  await observeGitComparison("/repo", "origin/main", true, "branch");
  await observeLocalGitComparison("/repo", "origin/main");
  expect(invoke).toHaveBeenNthCalledWith(1, "observe_git_comparison", {
    root: "/repo",
    base: "origin/main",
    refreshTarget: true,
    part: "branch",
  });
  expect(invoke).toHaveBeenNthCalledWith(2, "observe_git_comparison", {
    root: "/repo",
    base: "origin/main",
    refreshTarget: false,
    part: "local",
  });
});
