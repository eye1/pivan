import { EmptyState } from "../../../sharedComponents";
import { usePiSessionShell, type PiSessionTabView } from "../hooks/usePiSessionShell";
import { piSessionStatusClass } from "../domain/shellModel";
import { PiHarnessPanel } from "../../session-interaction/ui/PiHarnessPanel";
import type {
  QuestionnaireDraft,
  QuestionnaireDraftsByInstance,
} from "../../session-interaction/domain/questionnaire";

export function PiSessionHarnessStack({
  tabs,
  effectiveActivePiSessionId,
  focusCounter,
  renamePiSession,
  commandRenamePiSession,
  generateDefaultSessionName,
  inputDraftsBySessionId,
  setInputDraftForSession,
  questionnaireDraftsBySessionId,
  setQuestionnaireDraftForSession,
  clearQuestionnaireDraftForSession,
  onResponseListenerReady,
  isRecoveredSession = () => false,
}: {
  tabs: PiSessionTabView[];
  isRecoveredSession?: (sessionId: string) => boolean;
  effectiveActivePiSessionId: string | null;
  focusCounter: number;
  renamePiSession: (sessionId: string, name: string) => void;
  commandRenamePiSession: (sessionId: string, name: string) => Promise<void>;
  generateDefaultSessionName: () => string;
  inputDraftsBySessionId: Record<string, string>;
  setInputDraftForSession: (sessionId: string, value: string) => void;
  questionnaireDraftsBySessionId: Record<string, QuestionnaireDraftsByInstance>;
  setQuestionnaireDraftForSession: (
    sessionId: string,
    instanceKey: string,
    draft: QuestionnaireDraft,
  ) => void;
  clearQuestionnaireDraftForSession: (sessionId: string, instanceKey: string) => void;
  onResponseListenerReady: (sessionId: string) => void;
}) {
  const showPlaceholder = tabs.length === 0;

  return (
    <div className="pi-session-stack pi-session-stack--cockpit">
      {tabs.map((tab) => {
        const isActive = effectiveActivePiSessionId === tab.sessionId;
        return (
          <div key={tab.sessionId} className={isActive ? "pi-session active" : "pi-session hidden"}>
            <PiHarnessPanel
              sessionId={tab.sessionId}
              cockpitSessionId={tab.cockpitSessionId}
              focusCounter={isActive ? focusCounter : undefined}
              onRename={(name) => renamePiSession(tab.sessionId, name)}
              onCommandRename={(name) => commandRenamePiSession(tab.sessionId, name)}
              defaultSessionName={tab.label}
              initializeName={!isRecoveredSession(tab.sessionId)}
              generateDefaultSessionName={generateDefaultSessionName}
              draftText={inputDraftsBySessionId[tab.sessionId] ?? ""}
              onDraftTextChange={(value) => setInputDraftForSession(tab.sessionId, value)}
              questionnaireDrafts={questionnaireDraftsBySessionId[tab.sessionId] ?? {}}
              onQuestionnaireDraftChange={(instanceKey, draft) =>
                setQuestionnaireDraftForSession(tab.sessionId, instanceKey, draft)
              }
              onClearQuestionnaireDraft={(instanceKey) =>
                clearQuestionnaireDraftForSession(tab.sessionId, instanceKey)
              }
              onResponseListenerReady={() => onResponseListenerReady(tab.sessionId)}
              isActive={isActive}
            />
          </div>
        );
      })}
      {showPlaceholder ? (
        <div className="pi-session-placeholder pi-session-placeholder--cockpit">
          <div className="pi-session-line prompt">No AI session open</div>
          <div className="pi-session-line">
            Use the Editor toolbar 🤖 action or ⌘⇧N to start a Pi Harness session.
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PiSessionsSidebarPane() {
  const { tabs, canOpenPiSession, selectPiSession, closePiSession } = usePiSessionShell();

  return (
    <section className="task-surface pi-sessions-sidebar-surface" aria-label="AI Sessions">
      <div className="section-title-row">
        <div className="section-title no-margin">AI Sessions</div>
        <div className="task-filter-row">
          <span className="muted-note pi-sessions-shortcut-hint">⌘4</span>
        </div>
      </div>
      {tabs.length === 0 ? (
        <EmptyState
          title="No AI sessions"
          body={
            canOpenPiSession
              ? "Use the Editor toolbar 🤖 action or ⌘⇧N to start a Pi Harness session."
              : "Open a workspace before starting a Pi Harness session."
          }
        />
      ) : (
        <div
          className="pi-session-tab-list pi-session-sidebar-list"
          role="tablist"
          aria-label="AI sessions"
        >
          {tabs.map((tab) => (
            <button
              key={tab.sessionId}
              type="button"
              className={`tree-button pi-session-tab-button ${piSessionStatusClass(tab.status)}${tab.isActive ? " active" : ""}`}
              onClick={() => selectPiSession(tab.sessionId)}
              role="tab"
              aria-selected={tab.isActive}
              aria-description={
                tab.taskProgressPercent != null
                  ? `Task checklist progress: ${tab.taskProgressPercent}%`
                  : undefined
              }
              title={`Pi Harness · ${tab.label}`}
            >
              {tab.taskProgressPercent != null ? (
                <span
                  className="pi-session-tab-progress-fill"
                  style={{ width: `${tab.taskProgressPercent}%` }}
                  aria-hidden="true"
                />
              ) : null}
              <span className="pi-session-tab-main">
                <span className="pi-session-tab-label">
                  <span className="pi-session-tab-status-dot" aria-hidden="true" />
                  <span>{tab.label}</span>
                </span>
                <span className="pi-session-tab-subtitle">{tab.status}</span>
              </span>
              <span
                className="pi-session-close-button"
                role="button"
                aria-label={`Close ${tab.label}`}
                title={`Close ${tab.label}`}
                onClick={(event) => {
                  event.stopPropagation();
                  void closePiSession(tab.sessionId);
                }}
              >
                ×
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function PiSessionHarnessDock() {
  const { registerHarnessHost } = usePiSessionShell();
  return <div className="pi-session-cockpit-dock" ref={registerHarnessHost} />;
}
