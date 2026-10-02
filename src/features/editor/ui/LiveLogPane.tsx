import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LiveLogTab } from "../../../shared/editorTabs";
import { useAppSelector } from "../../../store/hooks";
import { retainedLogText } from "../domain/liveLogs";
import { useLiveLogSnapshot } from "../hooks/useLiveLogSnapshot";
import "./LiveLogPane.css";

export function LiveLogPane({ tab }: { tab: LiveLogTab }) {
  const workspace = useAppSelector((state) => state.workspace.summary?.root);
  const enabled = workspace === tab.workspaceRoot;
  const snapshot = useLiveLogSnapshot(tab.workspaceRoot, tab.path, enabled);
  const tail = useMemo(() => retainedLogText(snapshot?.text ?? ""), [snapshot?.text]);
  const [following, setFollowing] = useState(true);
  const viewport = useRef<HTMLDivElement>(null);
  const lastTop = useRef(0);
  const previousView = useRef<{ text: string; offset: number; version: string } | null>(null);
  const reset = snapshot?.reset;
  useLayoutEffect(() => {
    const element = viewport.current;
    const before = previousView.current;
    const offset = (snapshot?.offset ?? 0) + tail.droppedBytes;
    if (element) {
      if (following) element.scrollTop = element.scrollHeight;
      else if (snapshot?.reset) element.scrollTop = 0;
      else if (before && before.version === snapshot?.version && offset > before.offset) {
        const removed = new TextDecoder().decode(
          new TextEncoder().encode(before.text).slice(0, offset - before.offset),
        );
        const removedLines = removed.split("\n").length - 1;
        element.scrollTop = Math.max(0, element.scrollTop - removedLines * 18);
      }
      lastTop.current = element.scrollTop;
    }
    previousView.current =
      snapshot?.status === "live" ? { text: tail.text, offset, version: snapshot.version } : null;
  }, [tail, snapshot, following]);
  const state = !enabled
    ? "Workspace changed — reopen from its workspace"
    : !snapshot
      ? "Loading…"
      : snapshot.status === "missing"
        ? "Waiting for file — refreshes automatically"
        : snapshot.status === "rejected"
          ? "Rejected — only regular workspace tmp .log files without symlinks"
          : snapshot.status === "unavailable"
            ? "Unavailable — unreadable or non-text log; retrying"
            : reset
              ? "Live — file truncated or replaced"
              : "Live — refreshes every second";
  return (
    <section className="live-log-pane" aria-label="Live log viewer">
      <div className="live-log-toolbar">
        <span role="status">{state}</span>
        <span>Read-only · {following ? "Following" : "Paused"}</span>
        <button
          type="button"
          onClick={() => setFollowing((value) => !value)}
          aria-pressed={following}
        >
          {following ? "Pause" : "Follow"}
        </button>
      </div>
      <div className="live-log-path">{tab.path}</div>
      {snapshot?.omitted || tail.omitted ? (
        <div className="live-log-limit">
          Older content omitted · retained tail limited to 128 KiB / 1000 lines; full history is not
          available here.
        </div>
      ) : null}
      <div
        className="live-log-viewport"
        ref={viewport}
        role="region"
        aria-label="Log content"
        tabIndex={0}
        onScroll={() => {
          const element = viewport.current;
          if (!element) return;
          if (element.scrollTop < lastTop.current) setFollowing(false);
          lastTop.current = element.scrollTop;
        }}
      >
        <pre>{tail.text}</pre>
      </div>
    </section>
  );
}
