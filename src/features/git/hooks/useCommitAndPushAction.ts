import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { formatError } from "../../../lib/format";

export type CommitNotice = { tone: "success" | "error" | "info"; message: string };

/**
 * Owns the commit-and-push lifecycle: busy state, transient notice display,
 * and the async action wrapper.  Previously inlined in Sidebar.tsx.
 *
 * @param onCommitAndPushAll  async handler that returns a success message string on success.
 */
export function useCommitAndPushAction(onCommitAndPushAll: () => Promise<string>) {
  const [isCommittingAll, setIsCommittingAll] = useState(false);
  const [commitNotice, setCommitNotice] = useState<CommitNotice | null>(null);
  const commitNoticeTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (commitNoticeTimeoutRef.current !== null) {
        window.clearTimeout(commitNoticeTimeoutRef.current);
      }
    };
  }, []);

  const showCommitNotice = useCallback(
    (tone: CommitNotice["tone"], message: string, autoClearMs = 4000) => {
      if (commitNoticeTimeoutRef.current !== null) {
        window.clearTimeout(commitNoticeTimeoutRef.current);
        commitNoticeTimeoutRef.current = null;
      }
      setCommitNotice({ tone, message });
      if (autoClearMs <= 0) {
        return;
      }
      commitNoticeTimeoutRef.current = window.setTimeout(() => {
        setCommitNotice(null);
        commitNoticeTimeoutRef.current = null;
      }, autoClearMs);
    },
    [],
  );

  const handleCommitAndPushAll = useCallback(async () => {
    if (isCommittingAll) {
      return;
    }
    flushSync(() => {
      setIsCommittingAll(true);
      showCommitNotice("info", "Running git add, commit, and push…", 0);
    });
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    try {
      const message = await onCommitAndPushAll();
      showCommitNotice("success", message);
    } catch (error) {
      showCommitNotice("error", formatError(error, "commit and push"));
    } finally {
      setIsCommittingAll(false);
    }
  }, [isCommittingAll, onCommitAndPushAll, showCommitNotice]);

  return {
    isCommittingAll,
    commitNotice,
    handleCommitAndPushAll,
  };
}
