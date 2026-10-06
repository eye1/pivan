import { useSmokeScreenshots } from "../hooks/useSmokeScreenshots";

export function SmokeScreenshots({
  workspaceRoot,
  taskPath,
}: {
  workspaceRoot: string | null;
  taskPath: string | null;
}) {
  if (!workspaceRoot || !taskPath) return <p>Select a Cockpit task to view smoke screenshots.</p>;
  return (
    <ScreenshotViewer
      key={`${workspaceRoot}\n${taskPath}`}
      workspaceRoot={workspaceRoot}
      taskPath={taskPath}
    />
  );
}

function ScreenshotViewer({
  workspaceRoot,
  taskPath,
}: {
  workspaceRoot: string;
  taskPath: string;
}) {
  const view = useSmokeScreenshots(workspaceRoot, taskPath);
  return (
    <div className="smoke-screenshots">
      <p>Local smoke evidence is temporary and expires with task scratch cleanup.</p>
      {view.error && <p role="alert">Screenshot unavailable: {view.error}</p>}
      {!view.current && !view.error && (
        <p>No smoke screenshots yet. Completed captures appear here automatically.</p>
      )}
      {view.current && (
        <>
          <div className="smoke-screenshots-controls">
            <button type="button" disabled={view.index <= 0} onClick={() => view.navigate(-1)}>
              Previous
            </button>
            <span>
              {view.index + 1} / {view.files.length}
            </span>
            <button
              type="button"
              disabled={view.index >= view.files.length - 1}
              onClick={() => view.navigate(1)}
            >
              Next
            </button>
          </div>
          <p>{view.current.name}</p>
          {view.data ? (
            <img src={view.data} alt={view.current.name} onError={view.decodeFailed} />
          ) : (
            !view.error && <p>Loading screenshot…</p>
          )}
        </>
      )}
    </div>
  );
}
