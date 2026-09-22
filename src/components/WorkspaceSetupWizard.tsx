import { useState } from "react";
import type { WorkspaceSummary } from "../types";
import { useWorkspaceSetupFlow } from "../hooks/useWorkspaceSetupFlow";
import {
  SetupReadinessPanels,
  StartupReadinessBanner,
  WorkspaceConnectionPanel,
} from "./WorkspaceSetupPanels";
import { PiAuthDialog } from "../features/session-interaction/ui/PiAuthDialog";
import { WorkspaceSelectionDiagnosticsPanel } from "./WorkspaceSelectionDiagnosticsPanel";

type WorkspaceSetupWizardProps = {
  onWorkspaceReady: (summary: WorkspaceSummary) => void;
  onStartupReady?: () => void;
  onContinueAnyway?: () => void;
  continuedAnyway?: boolean;
};

export function WorkspaceSetupWizard({
  onWorkspaceReady,
  onStartupReady,
  onContinueAnyway,
  continuedAnyway = false,
}: WorkspaceSetupWizardProps) {
  const flow = useWorkspaceSetupFlow({ onWorkspaceReady, onStartupReady });
  const { hero, workspace } = flow;
  const [piLoginOpen, setPiLoginOpen] = useState(false);

  const handlePiLoginClosed = () => {
    setPiLoginOpen(false);
    void flow.actions.refreshPiReadiness();
  };

  return (
    <section
      className={`workspace-setup-wizard${continuedAnyway ? " startup-readiness-continued" : ""}`}
      aria-label={
        workspace.rememberedWorkspace
          ? "Startup readiness for remembered workspace"
          : "Startup readiness setup wizard"
      }
    >
      <div className="workspace-setup-shell">
        <header className="workspace-setup-hero">
          <div>
            <div className="workspace-setup-eyebrow">{hero.eyebrow}</div>
            <h1>{hero.title}</h1>
            <p>{hero.description}</p>
          </div>
          <ol className="workspace-setup-steps" aria-label="Startup readiness steps">
            <li className="active">
              {workspace.rememberedWorkspace ? "1 Workspace remembered" : "1 Workspace"}
            </li>
            <li>2 Prerequisites</li>
            <li>3 Pi readiness</li>
          </ol>
        </header>

        <WorkspaceSelectionDiagnosticsPanel
          diagnostics={workspace.setupState?.selectionDiagnostics}
        />

        <StartupReadinessBanner
          flow={flow}
          onContinueAnyway={onContinueAnyway}
          continuedAnyway={continuedAnyway}
        />

        <div className="workspace-setup-content">
          <div className="workspace-setup-primary">
            <WorkspaceConnectionPanel flow={flow} />
          </div>

          <div className="workspace-setup-secondary">
            <SetupReadinessPanels flow={flow} onOpenPiLogin={() => setPiLoginOpen(true)} />
          </div>
        </div>
      </div>
      {piLoginOpen ? (
        <PiAuthDialog mode="login" onClose={handlePiLoginClosed} onComplete={handlePiLoginClosed} />
      ) : null}
    </section>
  );
}
