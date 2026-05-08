import { useCallback, useEffect, useRef, useState } from "react";
import type { CockpitTurn, ReviewComment } from "../types";
import {
  addComment,
  updateComment,
  deleteComment,
  clearTurnComments,
  clearAllComments,
} from "../reviewComments";

// ---------------------------------------------------------------------------
// useReviewComments
//
// Owns per-terminal-session review comment state following the established
// Record<sessionId, ...> pattern (useCockpitSessionState, useTerminalHarness).
//
// Comments are in-memory only and cleared on task-activated / session-ended
// by watching the turns-array identity for resets.
// ---------------------------------------------------------------------------

export function useReviewComments(
  liveTerminalSessionId: number | null,
  turns: CockpitTurn[],
) {
  const [reviewCommentsBySession, setReviewCommentsBySession] = useState<
    Record<number, ReviewComment[]>
  >({});

  // Clear comments when the turn identity resets (new agent turn started —
  // old review data is stale).
  const prevTurnIdRef = useRef<string | null>(null);
  useEffect(() => {
    const newestTurnId = turns[0]?.turnId ?? null;
    if (prevTurnIdRef.current !== null && newestTurnId !== null && newestTurnId !== prevTurnIdRef.current) {
      // Turn identity changed — clear comments for the live session
      if (liveTerminalSessionId !== null) {
        setReviewCommentsBySession((current) => {
          const existing = current[liveTerminalSessionId];
          if (!existing || existing.length === 0) return current;
          return { ...current, [liveTerminalSessionId]: [] };
        });
      }
    }
    prevTurnIdRef.current = newestTurnId;
  }, [turns, liveTerminalSessionId]);

  // Derived: all comments for the live session
  const commentsForLiveSession: ReviewComment[] =
    liveTerminalSessionId !== null
      ? (reviewCommentsBySession[liveTerminalSessionId] ?? [])
      : [];

  // Derived: comments scoped to the currently selected turn in the cockpit
  const commentsForSelectedTurn = useCallback(
    (turnId: string | null): ReviewComment[] => {
      if (!turnId) return [];
      return commentsForLiveSession.filter((c) => c.turnId === turnId);
    },
    [commentsForLiveSession],
  );

  function addCommentForSession(
    sessionId: number,
    params: {
      turnId: string;
      filePath: string | null;
      lineStart: number | null;
      lineEnd: number | null;
      body: string;
    },
  ) {
    setReviewCommentsBySession((current) => ({
      ...current,
      [sessionId]: addComment(current[sessionId] ?? [], params),
    }));
  }

  function updateCommentForSession(
    sessionId: number,
    id: string,
    body: string,
  ) {
    setReviewCommentsBySession((current) => {
      const existing = current[sessionId];
      if (!existing) return current;
      return { ...current, [sessionId]: updateComment(existing, { id, body }) };
    });
  }

  function deleteCommentForSession(sessionId: number, id: string) {
    setReviewCommentsBySession((current) => {
      const existing = current[sessionId];
      if (!existing) return current;
      return { ...current, [sessionId]: deleteComment(existing, id) };
    });
  }

  function clearTurnCommentsForSession(sessionId: number, turnId: string) {
    setReviewCommentsBySession((current) => {
      const existing = current[sessionId];
      if (!existing) return current;
      return { ...current, [sessionId]: clearTurnComments(existing, turnId) };
    });
  }

  function clearAllCommentsForSession(sessionId: number) {
    setReviewCommentsBySession((current) => {
      if (!(sessionId in current)) return current;
      return { ...current, [sessionId]: clearAllComments() };
    });
  }

  return {
    commentsForLiveSession,
    commentsForSelectedTurn,
    addCommentForSession,
    updateCommentForSession,
    deleteCommentForSession,
    clearTurnCommentsForSession,
    clearAllCommentsForSession,
  };
}
