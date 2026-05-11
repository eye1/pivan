import { describe, it, expect } from "vitest";
import { gitSlice } from "../store/slices/gitSlice";
import type { GitState } from "../store/slices/gitSlice";

const { reducer, actions } = gitSlice;

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

describe("gitSlice — initial state", () => {
  it("has null gitStatus, selectedDiffPath, diff content, and false loading flags", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.gitStatus).toBeNull();
    expect(state.selectedDiffPath).toBeNull();
    expect(state.diffOriginalContent).toBeNull();
    expect(state.diffModifiedContent).toBeNull();
    expect(state.isLoadingGitStatus).toBe(false);
    expect(state.isLoadingDiff).toBe(false);
    expect(state.diffNotice).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// gitLoadStarted
// ---------------------------------------------------------------------------

describe("gitSlice — gitLoadStarted", () => {
  it("sets isLoadingGitStatus to true", () => {
    const state = reducer(undefined, actions.gitLoadStarted());
    expect(state.isLoadingGitStatus).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// gitStatusLoaded
// ---------------------------------------------------------------------------

describe("gitSlice — gitStatusLoaded", () => {
  it("sets gitStatus and clears loading flag", () => {
    const status = {
      branch: "main",
      repoRoot: "/repo",
      files: [{ path: "/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
    };
    const state = reducer(undefined, actions.gitStatusLoaded(status));
    expect(state.gitStatus).toEqual(status);
    expect(state.isLoadingGitStatus).toBe(false);
  });

  it("picks first file when no selection exists", () => {
    const status = {
      branch: "main",
      repoRoot: "/repo",
      files: [
        { path: "/a.ts", repoRelativePath: "a.ts", status: "M" as const },
        { path: "/b.ts", repoRelativePath: "b.ts", status: "A" as const },
      ],
    };
    const state = reducer(undefined, actions.gitStatusLoaded(status));
    expect(state.selectedDiffPath).toBe("/a.ts");
  });

  it("keeps selectedDiffPath when file still exists", () => {
    const status = {
      branch: "main",
      repoRoot: "/repo",
      files: [
        { path: "/a.ts", repoRelativePath: "a.ts", status: "M" as const },
        { path: "/b.ts", repoRelativePath: "b.ts", status: "M" as const },
      ],
    };
    const prev: GitState = {
      gitStatus: null,
      selectedDiffPath: "/b.ts",
      diffOriginalContent: null,
      diffModifiedContent: null,
      isLoadingGitStatus: false,
      isLoadingDiff: false,
      diffNotice: null,
    };
    const state = reducer(prev, actions.gitStatusLoaded(status));
    expect(state.selectedDiffPath).toBe("/b.ts");
  });

  it("falls back to first file when selectedDiffPath no longer exists", () => {
    const status = {
      branch: "main",
      repoRoot: "/repo",
      files: [{ path: "/b.ts", repoRelativePath: "b.ts", status: "M" as const }],
    };
    const prev: GitState = {
      gitStatus: null,
      selectedDiffPath: "/deleted.ts",
      diffOriginalContent: null,
      diffModifiedContent: null,
      isLoadingGitStatus: false,
      isLoadingDiff: false,
      diffNotice: null,
    };
    const state = reducer(prev, actions.gitStatusLoaded(status));
    expect(state.selectedDiffPath).toBe("/b.ts");
  });

  it("clears selectedDiffPath when no files at all", () => {
    const status = { branch: "main", repoRoot: "/repo", files: [] };
    const prev: GitState = {
      gitStatus: null,
      selectedDiffPath: "/old.ts",
      diffOriginalContent: null,
      diffModifiedContent: null,
      isLoadingGitStatus: false,
      isLoadingDiff: false,
      diffNotice: null,
    };
    const state = reducer(prev, actions.gitStatusLoaded(status));
    expect(state.selectedDiffPath).toBeNull();
  });

  it("handles null status", () => {
    const state = reducer(undefined, actions.gitStatusLoaded(null));
    expect(state.gitStatus).toBeNull();
    expect(state.isLoadingGitStatus).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// gitStatusLoadFailed
// ---------------------------------------------------------------------------

describe("gitSlice — gitStatusLoadFailed", () => {
  it("clears loading flag", () => {
    const prev: GitState = {
      gitStatus: null,
      selectedDiffPath: null,
      diffOriginalContent: null,
      diffModifiedContent: null,
      isLoadingGitStatus: true,
      isLoadingDiff: false,
      diffNotice: null,
    };
    const state = reducer(prev, actions.gitStatusLoadFailed());
    expect(state.isLoadingGitStatus).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// gitDiffLoadStarted
// ---------------------------------------------------------------------------

describe("gitSlice — gitDiffLoadStarted", () => {
  it("sets loading flag, selected path, and clears notice", () => {
    const prev: GitState = {
      gitStatus: null,
      selectedDiffPath: null,
      diffOriginalContent: null,
      diffModifiedContent: null,
      isLoadingGitStatus: false,
      isLoadingDiff: false,
      diffNotice: "previous error",
    };
    const state = reducer(prev, actions.gitDiffLoadStarted("/a.ts"));
    expect(state.isLoadingDiff).toBe(true);
    expect(state.selectedDiffPath).toBe("/a.ts");
    expect(state.diffNotice).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// gitDiffLoaded
// ---------------------------------------------------------------------------

describe("gitSlice — gitDiffLoaded", () => {
  it("sets diff content and clears loading flag", () => {
    const prev: GitState = {
      gitStatus: null,
      selectedDiffPath: "/a.ts",
      diffOriginalContent: null,
      diffModifiedContent: null,
      isLoadingGitStatus: false,
      isLoadingDiff: true,
      diffNotice: null,
    };
    const state = reducer(
      prev,
      actions.gitDiffLoaded({ path: "/a.ts", original: "old content", modified: "new content" }),
    );
    expect(state.diffOriginalContent).toBe("old content");
    expect(state.diffModifiedContent).toBe("new content");
    expect(state.isLoadingDiff).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// gitDiffLoadFailed
// ---------------------------------------------------------------------------

describe("gitSlice — gitDiffLoadFailed", () => {
  it("clears loading flag and sets notice", () => {
    const state = reducer(undefined, actions.gitDiffLoadFailed("connection timeout"));
    expect(state.isLoadingDiff).toBe(false);
    expect(state.diffNotice).toBe("connection timeout");
  });
});

// ---------------------------------------------------------------------------
// gitDiffPathSelected
// ---------------------------------------------------------------------------

describe("gitSlice — gitDiffPathSelected", () => {
  it("sets selected path and clears diff content + notice", () => {
    const prev: GitState = {
      gitStatus: null,
      selectedDiffPath: "/old.ts",
      diffOriginalContent: "old",
      diffModifiedContent: "new",
      isLoadingGitStatus: false,
      isLoadingDiff: false,
      diffNotice: "stale",
    };
    const state = reducer(prev, actions.gitDiffPathSelected("/new.ts"));
    expect(state.selectedDiffPath).toBe("/new.ts");
    expect(state.diffOriginalContent).toBeNull();
    expect(state.diffModifiedContent).toBeNull();
    expect(state.diffNotice).toBeNull();
  });

  it("handles null path", () => {
    const state = reducer(undefined, actions.gitDiffPathSelected(null));
    expect(state.selectedDiffPath).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// gitDiffNoticeSet
// ---------------------------------------------------------------------------

describe("gitSlice — gitDiffNoticeSet", () => {
  it("sets diffNotice manually", () => {
    const state = reducer(undefined, actions.gitDiffNoticeSet("custom notice"));
    expect(state.diffNotice).toBe("custom notice");
  });

  it("clears diffNotice", () => {
    const prev: GitState = {
      gitStatus: null,
      selectedDiffPath: null,
      diffOriginalContent: null,
      diffModifiedContent: null,
      isLoadingGitStatus: false,
      isLoadingDiff: false,
      diffNotice: "old",
    };
    const state = reducer(prev, actions.gitDiffNoticeSet(null));
    expect(state.diffNotice).toBeNull();
  });
});
