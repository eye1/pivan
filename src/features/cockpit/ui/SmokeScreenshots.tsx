import { useSmokeScreenshots } from "../hooks/useSmokeScreenshots";
import type { useSmokeScreenshotList } from "../hooks/useSmokeScreenshotList";

type ScreenshotMetadata = ReturnType<typeof useSmokeScreenshotList>;

export function SmokeScreenshots({
  workspaceRoot,
  taskPath,
  metadata,
}: {
  workspaceRoot: string | null;
  taskPath: string | null;
  metadata: ScreenshotMetadata;
}) {
  if (!workspaceRoot || !taskPath) return <p>Select a Cockpit task to view smoke screenshots.</p>;
  return (
    <ScreenshotViewer
      key={`${workspaceRoot}\n${taskPath}`}
      workspaceRoot={workspaceRoot}
      taskPath={taskPath}
      metadata={metadata}
    />
  );
}

function ScreenshotViewer({
  workspaceRoot,
  taskPath,
  metadata,
}: {
  workspaceRoot: string;
  taskPath: string;
  metadata: ScreenshotMetadata;
}) {
  const view = useSmokeScreenshots(workspaceRoot, taskPath, metadata);
  return (
    <div className="smoke-screenshots">
      {view.error && <p role="alert">Screenshot unavailable: {view.error}</p>}
      {!view.current && !view.error && (
        <p>No smoke screenshots yet. Completed captures appear here automatically.</p>
      )}
      {view.current && (
        <>
          <div className="smoke-screenshots-controls">
            <div className="smoke-screenshots-navigation">
              <button
                type="button"
                className="secondary-button compact-button"
                disabled={view.index <= 0}
                onClick={() => view.navigate(-1)}
              >
                Previous
              </button>
              <span>
                {view.index + 1} / {view.files.length}
              </span>
              <button
                type="button"
                className="secondary-button compact-button"
                disabled={view.index >= view.files.length - 1}
                onClick={() => view.navigate(1)}
              >
                Next
              </button>
            </div>
            <span className="smoke-screenshots-filename" title={view.current.name}>
              {view.current.name}
            </span>
          </div>
          <div className="smoke-screenshots-image">
            {view.data ? (
              <img src={view.data} alt={view.current.name} onError={view.decodeFailed} />
            ) : (
              !view.error && <p>Loading screenshot…</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
