import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { EmptyState } from "../../../sharedComponents";
import { usePiSessionShell, type PiSessionTabView } from "../hooks/usePiSessionShell";
import {
  movePiSessionId,
  piSessionStatusClass,
  type PiSessionInsertionEdge,
} from "../domain/shellModel";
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

interface RowInsertion {
  targetId: string;
  edge: PiSessionInsertionEdge;
}

function rowInsertionAt(list: HTMLDivElement, x: number, y: number): RowInsertion | null {
  const bounds = list.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
  let previousRow: HTMLElement | null = null;
  for (const row of list.querySelectorAll<HTMLElement>("[data-pi-session-id]")) {
    const rect = row.getBoundingClientRect();
    // Only the space before the first row targets the start of the list.
    // Every row (including its upper half) and its following gap target after it.
    if (y < rect.top) {
      return previousRow
        ? { targetId: previousRow.dataset.piSessionId!, edge: "after" }
        : { targetId: row.dataset.piSessionId!, edge: "before" };
    }
    if (y <= rect.bottom) return { targetId: row.dataset.piSessionId!, edge: "after" };
    previousRow = row;
  }
  return null;
}

/** Row-local mouse/trackpad gesture, deliberately independent of native file DnD. */
function useSessionRowDrag(
  tabs: PiSessionTabView[],
  reorder: (movedId: string, targetId: string, edge: PiSessionInsertionEdge) => void,
) {
  const gesture = useRef<{
    sourceId: string;
    pointerId: number;
    x: number;
    y: number;
    dragging: boolean;
    capture: HTMLElement;
  } | null>(null);
  const suppressClick = useRef(false);
  const [feedback, setFeedback] = useState<{
    sourceId: string;
    insertion: RowInsertion | null;
  } | null>(null);

  function finish() {
    const current = gesture.current;
    gesture.current = null;
    if (current?.dragging) suppressClick.current = true;
    if (current?.capture.hasPointerCapture(current.pointerId)) {
      current.capture.releasePointerCapture(current.pointerId);
    }
    setFeedback(null);
  }

  useEffect(
    () => () => {
      const current = gesture.current;
      gesture.current = null;
      if (current?.capture.hasPointerCapture(current.pointerId)) {
        current.capture.releasePointerCapture(current.pointerId);
      }
    },
    [],
  );

  function changesOrder(sourceId: string, insertion: RowInsertion) {
    const order = tabs.map((tab) => tab.sessionId);
    return movePiSessionId(order, sourceId, insertion.targetId, insertion.edge) !== order;
  }

  function validInsertion(event: ReactPointerEvent<HTMLDivElement>, sourceId: string) {
    const insertion = rowInsertionAt(event.currentTarget, event.clientX, event.clientY);
    return insertion && changesOrder(sourceId, insertion) ? insertion : null;
  }

  return {
    // Facts can change under a stationary pointer; never keep advertising a
    // placement that has since become an unchanged/invalid move.
    feedback:
      feedback?.insertion && !changesOrder(feedback.sourceId, feedback.insertion)
        ? { ...feedback, insertion: null }
        : feedback,
    handlers: {
      onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
        suppressClick.current = false;
        if (
          gesture.current ||
          event.button !== 0 ||
          !event.isPrimary ||
          event.pointerType === "touch"
        )
          return;
        const target = event.target;
        if (!(target instanceof Element) || target.closest(".pi-session-close-button")) return;
        const row = target.closest<HTMLElement>("[data-pi-session-id]");
        if (!row || !event.currentTarget.contains(row)) return;
        gesture.current = {
          sourceId: row.dataset.piSessionId!,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          dragging: false,
          capture: row,
        };
        row.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
        const current = gesture.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (!tabs.some((tab) => tab.sessionId === current.sourceId)) {
          finish();
          return;
        }
        if (
          !current.dragging &&
          Math.hypot(event.clientX - current.x, event.clientY - current.y) < 6
        )
          return;
        current.dragging = true;
        event.preventDefault();
        setFeedback({
          sourceId: current.sourceId,
          insertion: validInsertion(event, current.sourceId),
        });
      },
      onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
        const current = gesture.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const insertion = current.dragging ? validInsertion(event, current.sourceId) : null;
        if (insertion && tabs.some((tab) => tab.sessionId === current.sourceId)) {
          reorder(current.sourceId, insertion.targetId, insertion.edge);
        }
        finish();
      },
      onPointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
        if (gesture.current?.pointerId === event.pointerId) finish();
      },
      onLostPointerCapture(event: ReactPointerEvent<HTMLDivElement>) {
        if (gesture.current?.pointerId === event.pointerId) finish();
      },
      onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
        if (event.key === "Escape" && gesture.current) {
          event.preventDefault();
          finish();
        }
      },
      onClickCapture(event: React.MouseEvent<HTMLDivElement>) {
        if (event.detail > 0 && suppressClick.current) {
          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }
      },
      onDragStart(event: React.DragEvent<HTMLDivElement>) {
        event.preventDefault();
      },
    },
  };
}

export function PiSessionsSidebarPane() {
  const { tabs, canOpenPiSession, selectPiSession, closePiSession, reorderPiSession } =
    usePiSessionShell();
  const { feedback, handlers } = useSessionRowDrag(tabs, reorderPiSession);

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
          aria-description="Drop on a row to place after it, or in the space above the first row to move to the start."
          {...handlers}
        >
          {tabs.map((tab) => (
            <button
              key={tab.sessionId}
              type="button"
              data-pi-session-id={tab.sessionId}
              draggable={false}
              className={`tree-button pi-session-tab-button ${piSessionStatusClass(tab.status)}${tab.isActive ? " active" : ""}${feedback?.sourceId === tab.sessionId ? " pi-session-tab-dragging" : ""}${feedback?.insertion?.targetId === tab.sessionId ? (feedback.insertion.edge === "before" ? " pi-session-tab-insert-before" : " pi-session-tab-insert-after") : ""}`}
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
