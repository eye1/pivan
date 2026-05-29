import type {
  SessionActivityCounters,
  SessionReadFileEntry,
} from "../lib/piRpcSessionObservability";
import { relativeTime } from "../utils";

const COUNTER_LABELS: Array<{ key: keyof SessionActivityCounters; label: string }> = [
  { key: "reads", label: "Reads" },
  { key: "writes", label: "Writes" },
  { key: "edits", label: "Edits" },
  { key: "bash", label: "Bash" },
  { key: "thinking", label: "Thinking" },
  { key: "messages", label: "Messages" },
];

export function CockpitSessionCounters({ counters }: { counters: SessionActivityCounters }) {
  return (
    <section className="cockpit-session-widget cockpit-session-counters-widget">
      <div className="cockpit-session-widget-header">
        <div>
          <h3>Session counters</h3>
          <p>Stable Pi RPC activity for the live session.</p>
        </div>
      </div>
      <div className="cockpit-session-counter-grid" aria-label="Live session counters">
        {COUNTER_LABELS.map(({ key, label }) => (
          <div key={key} className="cockpit-session-counter">
            <span className="cockpit-session-counter-value">{counters[key]}</span>
            <span className="cockpit-session-counter-label">{label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function CockpitReadFilesWidget({
  files,
  onOpenFile,
  onRevealFile,
  onCopyPath,
}: {
  files: SessionReadFileEntry[];
  onOpenFile: (path: string) => void;
  onRevealFile: (path: string) => void;
  onCopyPath: (path: string) => void;
}) {
  return (
    <section className="cockpit-session-widget cockpit-read-files-widget">
      <div className="cockpit-session-widget-header">
        <div>
          <h3>Files read</h3>
          <p>
            {files.length === 0
              ? "No successful read activity yet."
              : "Latest read files in this Pi session."}
          </p>
        </div>
        {files.length > 0 ? (
          <span className="cockpit-session-widget-count">
            {files.length} file{files.length === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>

      {files.length === 0 ? (
        <div className="cockpit-read-files-empty">
          Read-file activity will appear here as tools complete.
        </div>
      ) : (
        <div className="cockpit-read-files-list" aria-label="Files read by the live session">
          {files.map((file) => (
            <article key={file.path} className="cockpit-read-file-row">
              <button className="cockpit-read-file-main" onClick={() => onOpenFile(file.path)}>
                <span className="cockpit-read-file-name">{file.fileName}</span>
                <span className="cockpit-read-file-path">{file.displayPath}</span>
              </button>
              <div className="cockpit-read-file-meta">
                <span>{file.readCount}×</span>
                <span>{relativeTime(file.lastReadTs)}</span>
                {file.latestRange ? <span>{file.latestRange}</span> : null}
                {file.latestMeta ? <span>{file.latestMeta}</span> : null}
                {file.errorCount > 0 ? (
                  <span className="cockpit-read-file-status unavailable">
                    {file.errorCount} failed
                  </span>
                ) : (
                  <span className="cockpit-read-file-status available">available</span>
                )}
              </div>
              <div className="cockpit-read-file-actions">
                <button
                  className="secondary-button compact-button icon-button"
                  onClick={() => onRevealFile(file.path)}
                  title="Reveal in project tree"
                >
                  📁
                </button>
                <button
                  className="secondary-button compact-button icon-button"
                  onClick={() => onCopyPath(file.path)}
                  title="Copy path"
                >
                  ⧉
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
