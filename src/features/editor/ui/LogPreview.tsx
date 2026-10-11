import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LogPreviewTab } from "../../../shared/editorTabs";
import type { LogPreviewView } from "../../../shared/logTail";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  logAutoRefreshChanged,
  logRefreshRequested,
  logRefreshCancelled,
  logViewCaptured,
} from "../state/tabsSlice";
import { logSnapshot, publishLogSnapshot } from "../state/logPreviewThunks";
import { startLogRefresh } from "../application/logRefresh";

const MAX_LOG_DISPLAY_LINES = 1000;
const LOG_LINE_HEIGHT = 20;
function displayTail(tab: LogPreviewTab) {
  const text = tab.snapshot.text.slice(-64 * 1024);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const omittedLines = Math.max(0, lines.length - MAX_LOG_DISPLAY_LINES);
  const prefix = lines.slice(0, omittedLines).join("");
  let offset = tab.snapshot.start + new TextEncoder().encode(prefix).length;
  const visible = lines.slice(omittedLines).map((line) => {
    const current = { text: line, offset };
    offset += new TextEncoder().encode(line).length;
    return current;
  });
  return {
    visible,
    omitted: tab.snapshot.omittedPrefix || omittedLines > 0,
    start: visible[0]?.offset ?? offset,
  };
}
export function LogPreviewToolbar({ tab }: { tab: LogPreviewTab }) {
  const dispatch = useAppDispatch();
  return (
    <div className="editor-toolbar-group log-preview-toolbar">
      <button
        type="button"
        className="tab"
        aria-label="Refresh"
        title="Refresh log"
        onClick={() => dispatch(logRefreshRequested(tab.id))}
      >
        <span aria-hidden="true">↺</span>
      </button>
      <label className="log-preview-auto-refresh">
        <input
          type="checkbox"
          checked={tab.autoRefresh}
          onChange={(event) =>
            dispatch(logAutoRefreshChanged({ tabId: tab.id, enabled: event.currentTarget.checked }))
          }
        />
        Auto-refresh
      </label>
    </div>
  );
}
export function LogPreview({ tab }: { tab: LogPreviewTab }) {
  const dispatch = useAppDispatch();
  const selectedWorkspace = useAppSelector((state) => state.workspace.summary);
  const { workspace, path, lifetime, id, autoRefresh, refreshRequest } = tab;
  const shouldRead = autoRefresh || refreshRequest !== tab.refreshSettled;
  useEffect(() => {
    if (!shouldRead || selectedWorkspace?.root !== workspace) return;
    const dispose = startLogRefresh({
      key: lifetime,
      automatic: autoRefresh,
      read: () => logSnapshot(workspace, path),
      publish: (snapshot) => {
        void dispatch(
          publishLogSnapshot(
            {
              tabId: id,
              lifetime,
              workspace,
              request: refreshRequest,
              automatic: autoRefresh,
              snapshot,
            },
            selectedWorkspace,
          ),
        );
      },
      schedule: (callback, delay) => setTimeout(callback, delay),
      cancel: (timer) => clearTimeout(timer),
    });
    return () => {
      dispose();
      dispatch(logRefreshCancelled({ tabId: id, lifetime, request: refreshRequest }));
    };
  }, [
    dispatch,
    id,
    lifetime,
    path,
    workspace,
    selectedWorkspace,
    shouldRead,
    autoRefresh,
    refreshRequest,
  ]);
  const display = useMemo(() => displayTail(tab), [tab]);
  const viewport = useRef<HTMLDivElement>(null);
  const reading = useRef<LogPreviewView>(
    tab.view ?? {
      scrollTop: 0,
      scrollLeft: 0,
      follow: true,
      anchorOffset: display.start,
      withinLine: 0,
    },
  );
  const previous = useRef({ version: tab.snapshot.version, size: tab.snapshot.size });
  const restoredScroll = useRef<{ top: number; left: number } | null>(null);
  const [evicted, setEvicted] = useState(false);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const view = reading.current;
    const reset =
      previous.current.version !== tab.snapshot.version ||
      tab.snapshot.size < previous.current.size;
    if (view.follow) element.scrollTop = element.scrollHeight;
    else {
      const index = reset
        ? 0
        : display.visible.findIndex((line) => line.offset >= view.anchorOffset);
      const lost = reset || view.anchorOffset < display.start;
      element.scrollTop = lost
        ? 0
        : index < 0
          ? Math.max(0, element.scrollHeight - element.clientHeight)
          : index * LOG_LINE_HEIGHT + view.withinLine;
      if (lost) setEvicted(true);
    }
    element.scrollLeft = view.scrollLeft;
    restoredScroll.current = { top: element.scrollTop, left: element.scrollLeft };
    previous.current = { version: tab.snapshot.version, size: tab.snapshot.size };
    // Refresh the retained byte anchor without changing the user's Follow decision.
    const line = display.visible[Math.floor(element.scrollTop / LOG_LINE_HEIGHT)];
    reading.current = {
      ...view,
      scrollTop: element.scrollTop,
      anchorOffset: line?.offset ?? display.start,
    };
  }, [display, tab.snapshot.version, tab.snapshot.size]);
  useEffect(
    () => () => {
      dispatch(logViewCaptured({ tabId: id, lifetime, view: reading.current }));
    },
    [dispatch, id, lifetime],
  );
  const onScroll = () => {
    const element = viewport.current;
    if (!element) return;
    if (
      restoredScroll.current?.top === element.scrollTop &&
      restoredScroll.current.left === element.scrollLeft
    )
      return;
    restoredScroll.current = null;
    const follow = element.scrollHeight - element.clientHeight - element.scrollTop <= 4;
    const line = display.visible[Math.floor(element.scrollTop / LOG_LINE_HEIGHT)];
    reading.current = {
      scrollTop: element.scrollTop,
      scrollLeft: element.scrollLeft,
      follow,
      anchorOffset: line?.offset ?? display.start,
      withinLine: element.scrollTop % LOG_LINE_HEIGHT,
    };
    if (follow) setEvicted(false);
  };
  const foreign = selectedWorkspace?.root !== workspace;
  const status = foreign
    ? "Origin workspace is no longer selected"
    : tab.snapshot.state === "ready"
      ? autoRefresh
        ? "Live · read-only"
        : "Paused · read-only snapshot"
      : (tab.snapshot.message ?? tab.snapshot.state);
  return (
    <section className="log-preview" aria-label="Read-only log preview">
      <div className="log-preview-status" role="status">
        <div>{path}</div>
        <div>{status}</div>
        {display.omitted && <div>Recent tail only · earlier bytes/lines omitted</div>}
        {evicted && <div>Earlier reading position left the retained tail; Follow remains Off</div>}
      </div>
      <div
        className="log-preview-viewport"
        ref={viewport}
        onScroll={onScroll}
        tabIndex={0}
        role="region"
        aria-label="Log text"
      >
        <pre>
          {display.visible.map((line) => (
            <span key={line.offset} data-log-offset={line.offset}>
              {line.text}
            </span>
          ))}
        </pre>
      </div>
    </section>
  );
}
