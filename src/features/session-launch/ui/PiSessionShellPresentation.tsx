import { Fragment, useEffect, useRef, type RefObject } from "react";
import type { PiSessionDisplayType } from "../../../shared/piSessionIdentity";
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

function useSessionListInteraction(
  tabs: PiSessionTabView[],
  setInteraction: (held: boolean, safeRelease?: boolean) => void,
  list: RefObject<HTMLDivElement | null>,
) {
  const interaction = useRef({ pointer: false, focus: false, action: false, closing: false });
  const actionTarget = useRef<string | null>(null);
  const publish = (safeRelease = false) => {
    const current = interaction.current;
    setInteraction(
      current.pointer || current.focus || current.action || current.closing,
      safeRelease,
    );
  };

  useEffect(() => {
    if (
      actionTarget.current &&
      !tabs.some((tab) => `${tab.sessionId}:${tab.cockpitSessionId}` === actionTarget.current)
    ) {
      actionTarget.current = "cancelled";
    }
  }, [tabs]);

  useEffect(() => {
    const outside = (event: Event) => {
      if (event.target instanceof Node && list.current?.contains(event.target)) return;
      const focus = !!list.current?.contains(document.activeElement);
      interaction.current = { pointer: false, focus, action: false, closing: false };
      actionTarget.current = null;
      setInteraction(focus, !focus);
    };
    const windowBlur = () => {
      interaction.current.closing = true;
      actionTarget.current = "cancelled";
      setInteraction(true);
    };
    interaction.current.pointer = list.current?.matches(":hover") ?? false;
    interaction.current.focus = !!list.current?.contains(document.activeElement);
    setInteraction(interaction.current.pointer || interaction.current.focus);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", outside, true);
    window.addEventListener("blur", windowBlur);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", outside, true);
      window.removeEventListener("blur", windowBlur);
      setInteraction(true);
    };
  }, [setInteraction, list]);

  return {
    begin(identity: string) {
      actionTarget.current = identity;
      interaction.current.action = true;
      interaction.current.closing = false;
      publish();
    },
    commit(identity: string, closing: boolean) {
      const valid = actionTarget.current === null || actionTarget.current === identity;
      actionTarget.current = null;
      interaction.current.action = false;
      if (valid && closing) interaction.current.closing = true;
      publish();
      return valid;
    },
    handlers: {
      onPointerEnter() {
        interaction.current.pointer = true;
        publish();
      },
      onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
        if (event.buttons === 0 && !interaction.current.action) interaction.current.closing = false;
        interaction.current.pointer = true;
        publish();
      },
      onPointerLeave() {
        interaction.current.pointer = false;
        publish(
          !interaction.current.closing && !interaction.current.action && !interaction.current.focus,
        );
      },
      onFocusCapture() {
        interaction.current.focus = true;
        publish();
      },
      onBlurCapture(event: React.FocusEvent<HTMLDivElement>) {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        interaction.current.focus = false;
        if (!event.relatedTarget) interaction.current.closing = true;
        publish(
          !interaction.current.closing && !interaction.current.action && !!event.relatedTarget,
        );
      },
      onKeyDownCapture(event: React.KeyboardEvent<HTMLDivElement>) {
        if (event.key !== "Escape") return;
        actionTarget.current = "cancelled";
        interaction.current.action = false;
        publish();
      },
      onPointerCancel() {
        actionTarget.current = "cancelled";
        interaction.current.action = false;
        publish();
      },
      onContextMenu(event: React.MouseEvent<HTMLDivElement>) {
        event.preventDefault();
      },
    },
  };
}

const sidebarTypeMarkers: Record<PiSessionDisplayType, { label: string; path: string } | null> = {
  epic: {
    label: "Epic assistant",
    path: "M1 4 6 1l5 3-5 3-5-3Zm0 4 5 3 5-3",
  },
  creator: {
    label: "Create task",
    path: "M3 1h4l2 2v8H3z M4.5 6.5h3m-1.5-1.5v3",
  },
  task: {
    label: "Implementation task",
    path: "M1.5 1.5h9v9h-9z M3.5 6l1.6 1.6L8.5 4",
  },
  other: null,
};

function SidebarSessionTypeIcon({ role = "other" }: { role?: PiSessionDisplayType }) {
  const marker = sidebarTypeMarkers[role];
  if (!marker) return null;
  return (
    <svg
      className="pi-session-tab-type-icon"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={marker.path} />
    </svg>
  );
}

function sidebarTabDescription({ displayRole = "other", taskProgressPercent }: PiSessionTabView) {
  const type = sidebarTypeMarkers[displayRole]?.label;
  const progress =
    taskProgressPercent == null ? undefined : `Task checklist progress: ${taskProgressPercent}%`;
  return [type, progress].filter(Boolean).join(" · ") || undefined;
}

export function PiSessionsSidebarPane() {
  const {
    tabs,
    epicSlugsById,
    canOpenPiSession,
    selectPiSession,
    closePiSession,
    setSessionListInteraction,
  } = usePiSessionShell();
  const listRef = useRef<HTMLDivElement>(null);
  const interaction = useSessionListInteraction(tabs, setSessionListInteraction, listRef);

  return (
    <section className="task-surface pi-sessions-sidebar-surface" aria-label="AI Sessions">
      <div className="section-title-row">
        <div className="section-title no-margin">AI Sessions</div>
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
          ref={listRef}
          {...interaction.handlers}
        >
          {tabs.map((tab, index) => (
            <Fragment key={tab.sessionId}>
              {index === 0 || tabs[index - 1].groupId !== tab.groupId ? (
                <div className="pi-session-group-heading" role="heading" aria-level={3}>
                  {tab.groupId
                    ? epicSlugsById?.get(tab.groupId)?.trim()
                      ? `${tab.groupId} · ${epicSlugsById.get(tab.groupId)}`
                      : tab.groupId
                    : "Other"}
                </div>
              ) : null}
              <button
                key={tab.sessionId}
                type="button"
                data-pi-session-id={tab.sessionId}
                draggable={false}
                className={`tree-button pi-session-tab-button ${piSessionStatusClass(tab.status)}${tab.isActive ? " active" : ""}`}
                onPointerDown={() => interaction.begin(`${tab.sessionId}:${tab.cockpitSessionId}`)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ")
                    interaction.begin(`${tab.sessionId}:${tab.cockpitSessionId}`);
                }}
                onClick={() => {
                  if (interaction.commit(`${tab.sessionId}:${tab.cockpitSessionId}`, false))
                    selectPiSession(tab.sessionId);
                }}
                role="tab"
                aria-selected={tab.isActive}
                aria-description={sidebarTabDescription(tab)}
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
                    <span>{tab.label}</span>
                  </span>
                  <span className="pi-session-tab-subtitle">
                    <span className="pi-session-tab-status-dot" aria-hidden="true" />
                    <span
                      className={
                        tab.status === "connected" ||
                        tab.status === "idle" ||
                        tab.status === "running"
                          ? "pi-session-tab-status-screen-reader"
                          : undefined
                      }
                    >
                      {tab.status === "connected" ? "idle" : tab.status}
                    </span>
                    <SidebarSessionTypeIcon role={tab.displayRole} />
                  </span>
                </span>
                <span
                  className="pi-session-close-button"
                  role="button"
                  tabIndex={0}
                  aria-label={`Close ${tab.label}`}
                  title={`Close ${tab.label}`}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    interaction.begin(`${tab.sessionId}:${tab.cockpitSessionId}`);
                  }}
                  onKeyUp={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (interaction.commit(`${tab.sessionId}:${tab.cockpitSessionId}`, true))
                      void closePiSession(tab.sessionId);
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (interaction.commit(`${tab.sessionId}:${tab.cockpitSessionId}`, true))
                      void closePiSession(tab.sessionId);
                  }}
                >
                  ×
                </span>
              </button>
            </Fragment>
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
