import { describe, it, expect, beforeEach } from "vitest";
import {
  addComment,
  updateComment,
  deleteComment,
  clearTurnComments,
  clearAllComments,
  resetCommentIdCounter,
} from "../reviewComments";
import type { ReviewComment } from "../types";

function makeComment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: "rc-1",
    turnId: "turn-1",
    filePath: "/ws/src/App.tsx",
    lineStart: 42,
    lineEnd: 44,
    body: "Fix this",
    createdTs: 1000,
    updatedTs: 1000,
    ...overrides,
  };
}

describe("reviewComments reducer", () => {
  beforeEach(() => {
    resetCommentIdCounter();
  });

  describe("addComment", () => {
    it("adds a comment to empty state", () => {
      const result = addComment([], {
        turnId: "turn-1",
        filePath: "/ws/src/App.tsx",
        lineStart: 42,
        lineEnd: 44,
        body: "Fix this",
      });
      expect(result).toHaveLength(1);
      expect(result[0].turnId).toBe("turn-1");
      expect(result[0].filePath).toBe("/ws/src/App.tsx");
      expect(result[0].lineStart).toBe(42);
      expect(result[0].lineEnd).toBe(44);
      expect(result[0].body).toBe("Fix this");
      expect(result[0].id).toMatch(/^rc-/);
    });

    it("generates unique IDs", () => {
      const r1 = addComment([], {
        turnId: "turn-1",
        filePath: "/ws/a.ts",
        lineStart: 1,
        lineEnd: 1,
        body: "a",
      });
      const r2 = addComment(r1, {
        turnId: "turn-1",
        filePath: "/ws/b.ts",
        lineStart: 2,
        lineEnd: 2,
        body: "b",
      });
      expect(r2).toHaveLength(2);
      expect(r2[0].id).not.toBe(r2[1].id);
    });

    it("adds overall comment with null filePath and lineStart", () => {
      const result = addComment([], {
        turnId: "turn-1",
        filePath: null,
        lineStart: null,
        lineEnd: null,
        body: "Looks good overall",
      });
      expect(result[0].filePath).toBeNull();
      expect(result[0].lineStart).toBeNull();
    });

    it("appends to existing comments", () => {
      const existing = [makeComment({ id: "existing" })];
      const result = addComment(existing, {
        turnId: "turn-1",
        filePath: "/ws/src/lib.rs",
        lineStart: 120,
        lineEnd: 130,
        body: "Review lib",
      });
      expect(result).toHaveLength(2);
      expect(result[0].id).toBe("existing");
    });

    it("sets createdTs and updatedTs", () => {
      const before = Date.now();
      const result = addComment([], {
        turnId: "turn-1",
        filePath: "/ws/a.ts",
        lineStart: 1,
        lineEnd: 1,
        body: "test",
      });
      const after = Date.now();
      expect(result[0].createdTs).toBeGreaterThanOrEqual(before);
      expect(result[0].createdTs).toBeLessThanOrEqual(after);
      expect(result[0].updatedTs).toBe(result[0].createdTs);
    });
  });

  describe("updateComment", () => {
    it("updates the body of an existing comment", () => {
      const state = [makeComment({ id: "rc-1", body: "old" })];
      const result = updateComment(state, { id: "rc-1", body: "new" });
      expect(result[0].body).toBe("new");
    });

    it("updates updatedTs on modification", () => {
      const state = [makeComment({ id: "rc-1", updatedTs: 1000 })];
      const before = Date.now();
      const result = updateComment(state, { id: "rc-1", body: "updated" });
      expect(result[0].updatedTs).toBeGreaterThanOrEqual(before);
    });

    it("does not modify other comments", () => {
      const state = [
        makeComment({ id: "rc-1", body: "first" }),
        makeComment({ id: "rc-2", body: "second" }),
      ];
      const result = updateComment(state, { id: "rc-1", body: "updated" });
      expect(result[0].body).toBe("updated");
      expect(result[1].body).toBe("second");
    });

    it("returns unchanged state when id not found", () => {
      const state = [makeComment({ id: "rc-1" })];
      const result = updateComment(state, { id: "nonexistent", body: "x" });
      expect(result).toEqual(state);
    });
  });

  describe("deleteComment", () => {
    it("removes the specified comment", () => {
      const state = [
        makeComment({ id: "rc-1" }),
        makeComment({ id: "rc-2" }),
      ];
      const result = deleteComment(state, "rc-1");
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("rc-2");
    });

    it("returns same array when id not found", () => {
      const state = [makeComment({ id: "rc-1" })];
      const result = deleteComment(state, "nonexistent");
      expect(result).toHaveLength(1);
    });

    it("returns empty array when deleting last comment", () => {
      const state = [makeComment({ id: "rc-1" })];
      const result = deleteComment(state, "rc-1");
      expect(result).toHaveLength(0);
    });
  });

  describe("clearTurnComments", () => {
    it("removes all comments for a given turn", () => {
      const state = [
        makeComment({ id: "rc-1", turnId: "turn-1" }),
        makeComment({ id: "rc-2", turnId: "turn-2" }),
        makeComment({ id: "rc-3", turnId: "turn-1" }),
      ];
      const result = clearTurnComments(state, "turn-1");
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("rc-2");
    });

    it("returns unchanged when no comments match the turn", () => {
      const state = [makeComment({ id: "rc-1", turnId: "turn-1" })];
      const result = clearTurnComments(state, "turn-2");
      expect(result).toEqual(state);
    });
  });

  describe("clearAllComments", () => {
    it("returns an empty array", () => {
      const state = [
        makeComment({ id: "rc-1" }),
        makeComment({ id: "rc-2" }),
      ];
      expect(clearAllComments()).toEqual([]);
    });
  });
});
