import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LogPreviewTab } from "../../../shared/editorTabs";
import type { LogPreviewView, LogTailSnapshot } from "../../../shared/logTail";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { logAutoRefreshChanged, logRefreshRequested, logViewCaptured } from "../state/tabsSlice";
import { useLogPreviewRefresh } from "../hooks/useLogPreviewRefresh";

const MAX_LOG_DISPLAY_LINES = 1000;
/** Coordinates are scroll-content pixels, bounded to the rendered tail only. */
function lineGeometry(element: HTMLDivElement) {
  const origin = element.getBoundingClientRect().top + element.clientTop - element.scrollTop;
  return Array.from(element.querySelectorAll<HTMLElement>("[data-log-offset]"), (line) => {
    const rect = line.getBoundingClientRect();
    return { offset: Number(line.dataset.logOffset), top: rect.top - origin, height: rect.height };
  });
}
function captureReading(element: HTMLDivElement, follow: boolean, start: number): LogPreviewView {
  const lines = lineGeometry(element);
  const line = lines.find((line) => line.top + line.height > element.scrollTop) ?? lines.at(-1);
  return {
    scrollTop: element.scrollTop,
    scrollLeft: 0,
    follow,
    anchorOffset: line?.offset ?? start,
    withinLine: line ? Math.max(0, Math.min(element.scrollTop - line.top, line.height - 1)) : 0,
  };
}
function displayTail(snapshot: LogTailSnapshot) {
  const text = snapshot.text.slice(-64 * 1024);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const omittedLines = Math.max(0, lines.length - MAX_LOG_DISPLAY_LINES);
  const prefix = lines.slice(0, omittedLines).join("");
  let offset = snapshot.start + new TextEncoder().encode(prefix).length;
  const visible = lines.slice(omittedLines).map((line) => {
    const current = { text: line, offset };
    offset += new TextEncoder().encode(line).length;
    return current;
  });
  return {
    visible,
    omitted: snapshot.omittedPrefix || omittedLines > 0,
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
  const { workspace, path, lifetime, id, autoRefresh } = tab;
  useLogPreviewRefresh(tab);
  const display = useMemo(() => displayTail(tab.snapshot), [tab.snapshot]);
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
  const layout = useRef({ width: 0, height: 0, content: 0 });
  const restoreLayout = useRef<(() => void) | null>(null);
  const [evicted, setEvicted] = useState(false);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const view = reading.current;
    const reset =
      previous.current.version !== tab.snapshot.version ||
      tab.snapshot.size < previous.current.size;
    const lost = !view.follow && (reset || view.anchorOffset < display.start);
    if (lost) setEvicted(true);
    if (lost) reading.current = { ...view, anchorOffset: display.start, withinLine: 0 };
    const restore = () => {
      const current = reading.current;
      const line = lineGeometry(element).find((line) => line.offset >= current.anchorOffset);
      const withinLine = line ? Math.min(current.withinLine, Math.max(0, line.height - 1)) : 0;
      element.scrollTop = current.follow
        ? element.scrollHeight
        : line
          ? Math.max(0, line.top + withinLine)
          : 0;
      element.scrollLeft = 0;
      layout.current = {
        width: element.clientWidth,
        height: element.clientHeight,
        content: element.scrollHeight,
      };
      restoredScroll.current = { top: element.scrollTop, left: 0 };
      // Retain logical intent even when widening clamps the physical scrollbar.
      // A real subsequent user scroll replaces it with the visible anchor.
      reading.current = current.follow
        ? captureReading(element, true, display.start)
        : { ...current, withinLine, scrollTop: element.scrollTop, scrollLeft: 0 };
    };
    restoreLayout.current = restore;
    restore();
    previous.current = { version: tab.snapshot.version, size: tab.snapshot.size };
    let disposed = false;
    const observer = new ResizeObserver(() => {
      if (!disposed) restore();
    });
    observer.observe(element);
    const body = element.querySelector("pre");
    if (body) observer.observe(body);
    return () => {
      disposed = true;
      restoreLayout.current = null;
      observer.disconnect();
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
    // WebKit can deliver the clamped scroll before ResizeObserver's callback.
    if (
      layout.current.width !== element.clientWidth ||
      layout.current.height !== element.clientHeight ||
      layout.current.content !== element.scrollHeight
    ) {
      restoreLayout.current?.();
      return;
    }
    if (
      restoredScroll.current?.top === element.scrollTop &&
      restoredScroll.current.left === element.scrollLeft
    )
      return;
    restoredScroll.current = null;
    const follow = element.scrollHeight - element.clientHeight - element.scrollTop <= 4;
    element.scrollLeft = 0;
    reading.current = captureReading(element, follow, display.start);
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
