import { useState } from "react";
import type { WorkspaceSelectionDiagnostics } from "../../../types/workspaceSelectionDiagnostics";
import { formatWorkspaceSelectionDiagnostics } from "../domain/workspaceSelectionDiagnostics";
import "./WorkspaceSelectionDiagnosticsPanel.css";

export function WorkspaceSelectionDiagnosticsPanel({
  diagnostics,
}: {
  diagnostics: WorkspaceSelectionDiagnostics | undefined;
}) {
  const [copyStatus, setCopyStatus] = useState("");
  const text = formatWorkspaceSelectionDiagnostics(diagnostics);
  if (!diagnostics?.firstAttempt) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Copied workspace diagnostics");
    } catch {
      setCopyStatus("Copy failed — select and copy the text below.");
    }
  };

  return (
    <details className="workspace-selection-diagnostics" open>
      <summary>Workspace selection diagnostics</summary>
      <p>Share this diagnostic text before choosing the folder again. It includes local paths.</p>
      <button type="button" className="secondary-button" onClick={() => void copy()}>
        Copy workspace diagnostics
      </button>
      <span role="status">{copyStatus}</span>
      <pre>{text}</pre>
    </details>
  );
}
