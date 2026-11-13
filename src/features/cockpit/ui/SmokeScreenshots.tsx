import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { useSmokeScreenshots } from "../hooks/useSmokeScreenshots";
import { useSmokeThumbnail, useSmokeThumbnailQueue } from "../hooks/useSmokeThumbnail";
import type { useSmokeScreenshotList } from "../hooks/useSmokeScreenshotList";
import type { TaskScreenshot } from "../../../services/workspace";

type ScreenshotMetadata = ReturnType<typeof useSmokeScreenshotList>;
type Presentation = "gallery" | "detail";
type ViewerProps = {
  workspaceRoot: string;
  taskPath: string;
  metadata: ScreenshotMetadata;
  selectedName: string | null;
  presentation: Presentation;
  onSelected: (name: string, presentation: Presentation) => void;
};

export function SmokeScreenshots({
  workspaceRoot,
  taskPath,
  sessionKey,
  ...props
}: Omit<ViewerProps, "workspaceRoot" | "taskPath"> & {
  workspaceRoot: string | null;
  taskPath: string | null;
  sessionKey: string;
}) {
  if (!workspaceRoot || !taskPath) return <p>Select a Cockpit task to view smoke screenshots.</p>;
  return (
    <ScreenshotViewer
      key={JSON.stringify([sessionKey, workspaceRoot, taskPath])}
      workspaceRoot={workspaceRoot}
      taskPath={taskPath}
      {...props}
    />
  );
}

function ScreenshotViewer(props: ViewerProps) {
  const { workspaceRoot, taskPath, metadata, selectedName, presentation, onSelected } = props;
  const gallery = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const returning = useRef(false);
  const wasDetail = useRef(false);
  const enqueue = useSmokeThumbnailQueue();
  const isDetail = presentation === "detail";
  useLayoutEffect(() => {
    if (isDetail && !wasDetail.current) detail.current?.querySelector("button")?.focus();
    else if (returning.current && gallery.current) {
      gallery.current.scrollTop = scroll.current;
      const cards = Array.from(gallery.current.querySelectorAll<HTMLButtonElement>("button"));
      const target = cards.find((card) => card.dataset.smokeName === selectedName) ?? cards[0];
      (target ?? gallery.current).focus({ preventScroll: true });
      returning.current = false;
    }
    wasDetail.current = isDetail;
  }, [isDetail, selectedName]);
  const back = () => {
    returning.current = true;
    if (selectedName) onSelected(selectedName, "gallery");
  };
  return (
    <div className="smoke-screenshots">
      {!isDetail && metadata.error && <p role="alert">Screenshot unavailable: {metadata.error}</p>}
      {!isDetail && !metadata.files.length && !metadata.error && <EmptyScreenshots />}
      <div
        ref={gallery}
        tabIndex={-1}
        className="smoke-screenshots-gallery"
        hidden={isDetail}
        aria-label="Smoke screenshots"
      >
        {!isDetail &&
          metadata.files.map((file) => (
            <Thumbnail
              key={file.name}
              file={file}
              root={gallery}
              workspaceRoot={workspaceRoot}
              taskPath={taskPath}
              enabled={!isDetail}
              enqueue={enqueue}
              onOpen={() => {
                scroll.current = gallery.current?.scrollTop ?? 0;
                onSelected(file.name, "detail");
              }}
            />
          ))}
      </div>
      {isDetail && <ScreenshotDetail {...props} detailRef={detail} onBack={back} />}
    </div>
  );
}

function EmptyScreenshots() {
  return <p>No smoke screenshots yet. Completed captures appear here automatically.</p>;
}

function Thumbnail({
  file,
  root,
  workspaceRoot,
  taskPath,
  enabled,
  enqueue,
  onOpen,
}: {
  file: TaskScreenshot;
  root: React.RefObject<HTMLDivElement | null>;
  workspaceRoot: string;
  taskPath: string;
  enabled: boolean;
  enqueue: ReturnType<typeof useSmokeThumbnailQueue>;
  onOpen: () => void;
}) {
  const card = useRef<HTMLButtonElement>(null);
  const preview = useSmokeThumbnail(card, root, workspaceRoot, taskPath, file, enabled, enqueue);
  const filename = file.name.split("/").at(-1) ?? file.name;
  return (
    <button
      ref={card}
      type="button"
      className="smoke-screenshots-card"
      data-smoke-name={file.name}
      title={file.name}
      aria-label={`Open ${file.name}`}
      onClick={onOpen}
    >
      <span className="smoke-screenshots-preview">
        {preview?.url ? (
          <img src={preview.url} alt="" />
        ) : (
          <span title={preview?.error}>{preview?.error ? "Preview unavailable" : "Loading…"}</span>
        )}
      </span>
      <span className="smoke-screenshots-card-name">{filename}</span>
    </button>
  );
}

function ScreenshotDetail({
  workspaceRoot,
  taskPath,
  metadata,
  selectedName,
  onSelected,
  detailRef,
  onBack,
}: ViewerProps & {
  detailRef: React.RefObject<HTMLDivElement | null>;
  onBack: () => void;
}) {
  const view = useSmokeScreenshots(workspaceRoot, taskPath, metadata, selectedName, (name) =>
    onSelected(name, "detail"),
  );
  const handleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
      )
    )
      return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Backspace") onBack();
      else view.navigate(event.key === "ArrowLeft" ? -1 : 1);
    }
  };
  return (
    <div ref={detailRef} className="smoke-screenshots-detail" onKeyDown={handleKey}>
      <div className="smoke-screenshots-controls">
        <div className="smoke-screenshots-navigation">
          <button type="button" className="secondary-button compact-button" onClick={onBack}>
            Back
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={view.index <= 0}
            onClick={() => view.navigate(-1)}
          >
            Previous
          </button>
          <span>
            {view.current ? view.index + 1 : 0} / {view.files.length}
          </span>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={!view.current || view.index >= view.files.length - 1}
            onClick={() => view.navigate(1)}
          >
            Next
          </button>
        </div>
        {view.current && (
          <span className="smoke-screenshots-filename" title={view.current.name}>
            {view.current.name}
          </span>
        )}
      </div>
      {view.error && <p role="alert">Screenshot unavailable: {view.error}</p>}
      {!view.current && !view.error && <EmptyScreenshots />}
      {view.current && (
        <div className="smoke-screenshots-image">
          {view.data ? (
            <img src={view.data} alt={view.current.name} onError={view.decodeFailed} />
          ) : (
            !view.error && <p>Loading screenshot…</p>
          )}
        </div>
      )}
    </div>
  );
}
