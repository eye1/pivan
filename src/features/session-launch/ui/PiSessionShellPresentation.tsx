import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { shallowEqual } from "react-redux";
import type { PiSessionDisplayType } from "../../../shared/piSessionIdentity";
import { EmptyState } from "../../../sharedComponents";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  cockpitRailPanelSet,
  userAiSessionsSubtabChanged,
} from "../../../store/slices/uiPrefsSlice";
import {
  ActivePiSessionContext,
  usePiSessionShell,
  type PiSessionShellContextValue,
  type PiSessionTabView,
} from "../hooks/usePiSessionShell";
import { piSessionStatusClass } from "../domain/shellModel";
import { endedTabsContinuedElsewhere } from "../domain/resumeAvailability";
import type { PinnedResumeState, PinnedSession } from "../domain/pinnedSessions";
import { useOpenSessionPins, usePinnedSessionGroups } from "../hooks/usePinnedSessions";
import { SessionPinButton } from "./SessionPinButton";
import { SessionTreeRows, type SessionTreeRowExtras } from "./SessionTreeRows";
import { usePinnedSessionResume } from "../hooks/usePinnedSessionResume";
import { PiHarnessPanel } from "../../session-interaction/ui/PiHarnessPanel";
import type {
  QuestionnaireDraft,
  QuestionnaireDraftsByInstance,
} from "../../session-interaction/domain/questionnaire";

const EMPTY_DRAFTS: QuestionnaireDraftsByInstance = {};

interface HarnessActions {
  isRecoveredSession?: (sessionId: string) => boolean;
  renamePiSession: (sessionId: string, name: string) => void;
  commandRenamePiSession: (sessionId: string, name: string) => Promise<void>;
  generateDefaultSessionName: () => string;
  setInputDraftForSession: (sessionId: string, value: string) => void;
  registerCloseInputCheck?: (sessionId: string, check: () => boolean) => () => void;
  setQuestionnaireDraftForSession: (
    sessionId: string,
    instanceKey: string,
    draft: QuestionnaireDraft,
  ) => void;
  clearQuestionnaireDraftForSession: (sessionId: string, instanceKey: string) => void;
  onResponseListenerReady: (sessionId: string) => void;
}

const PiSessionHarness = memo(function PiSessionHarness({
  tab,
  isActive,
  retainTranscript,
  transcriptDocked,
  copyAssistantReply,
  focusCounter,
  showLatest,
  draft,
  questionnaireDrafts,
  continuesElsewhere,
  actions,
}: {
  tab: PiSessionTabView;
  isActive: boolean;
  retainTranscript: boolean;
  transcriptDocked: boolean;
  copyAssistantReply?: boolean;
  focusCounter?: number;
  showLatest?: number;
  draft: string;
  questionnaireDrafts: QuestionnaireDraftsByInstance;
  continuesElsewhere: boolean;
  actions: HarnessActions;
}) {
  const id = tab.sessionId;
  const callbacks = useMemo(
    () => ({
      onRename: (name: string) => actions.renamePiSession(id, name),
      onCommandRename: (name: string) => actions.commandRenamePiSession(id, name),
      onDraftTextChange: (value: string) => actions.setInputDraftForSession(id, value),
      registerCloseInputCheck: actions.registerCloseInputCheck?.bind(null, id),
      onQuestionnaireDraftChange: (key: string, value: QuestionnaireDraft) =>
        actions.setQuestionnaireDraftForSession(id, key, value),
      onClearQuestionnaireDraft: (key: string) =>
        actions.clearQuestionnaireDraftForSession(id, key),
      onResponseListenerReady: () => actions.onResponseListenerReady(id),
    }),
    [actions, id],
  );
  return (
    <div className={isActive ? "pi-session active" : "pi-session hidden"}>
      <PiHarnessPanel
        {...callbacks}
        sessionId={id}
        cockpitSessionId={tab.cockpitSessionId}
        focusCounter={focusCounter}
        showLatest={showLatest}
        defaultSessionName={tab.label}
        initializeName={!actions.isRecoveredSession?.(id)}
        generateDefaultSessionName={actions.generateDefaultSessionName}
        draftText={draft}
        questionnaireDrafts={questionnaireDrafts}
        isActive={isActive}
        retainTranscript={retainTranscript}
        transcriptDocked={transcriptDocked}
        copyAssistantReply={copyAssistantReply}
        continuesElsewhere={continuesElsewhere}
      />
    </div>
  );
});

export const PiSessionHarnessStack = memo(function PiSessionHarnessStack({
  tabs,
  effectiveActivePiSessionId,
  copyAssistantReply,
  transcriptDocked = true,
  focusCounter,
  latestRequest,
  inputDraftsBySessionId,
  questionnaireDraftsBySessionId,
  isRecoveredSession,
  renamePiSession,
  commandRenamePiSession,
  generateDefaultSessionName,
  setInputDraftForSession,
  registerCloseInputCheck,
  setQuestionnaireDraftForSession,
  clearQuestionnaireDraftForSession,
  onResponseListenerReady,
}: HarnessActions & {
  tabs: PiSessionTabView[];
  effectiveActivePiSessionId: string | null;
  copyAssistantReply?: boolean;
  transcriptDocked?: boolean;
  focusCounter: number;
  latestRequest?: { sessionId: string; count: number };
  inputDraftsBySessionId: Record<string, string>;
  questionnaireDraftsBySessionId: Record<string, QuestionnaireDraftsByInstance>;
}) {
  const actions = useMemo(
    () => ({
      isRecoveredSession,
      renamePiSession,
      commandRenamePiSession,
      generateDefaultSessionName,
      setInputDraftForSession,
      registerCloseInputCheck,
      setQuestionnaireDraftForSession,
      clearQuestionnaireDraftForSession,
      onResponseListenerReady,
    }),
    [
      isRecoveredSession,
      renamePiSession,
      commandRenamePiSession,
      generateDefaultSessionName,
      setInputDraftForSession,
      registerCloseInputCheck,
      setQuestionnaireDraftForSession,
      clearQuestionnaireDraftForSession,
      onResponseListenerReady,
    ],
  );
  const [recent, setRecent] = useState({
    active: effectiveActivePiSessionId,
    previous: null as string | null,
  });
  const previous = recent.active === effectiveActivePiSessionId ? recent.previous : recent.active;
  if (recent.active !== effectiveActivePiSessionId) {
    setRecent({ active: effectiveActivePiSessionId, previous });
  }

  const continuedTabs = useAppSelector(
    (state) => endedTabsContinuedElsewhere(tabs, state.piRpc.sessions),
    shallowEqual,
  );

  const stableHarnessOrder = useMemo(
    () =>
      [...tabs].sort((a, b) =>
        a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0,
      ),
    [tabs],
  );

  return (
    <div className="pi-session-stack pi-session-stack--cockpit">
      {stableHarnessOrder.map((tab) => {
        const isActive = effectiveActivePiSessionId === tab.sessionId;
        return (
          <PiSessionHarness
            key={tab.sessionId}
            tab={tab}
            isActive={isActive}
            retainTranscript={tab.sessionId === previous}
            transcriptDocked={transcriptDocked}
            copyAssistantReply={copyAssistantReply}
            focusCounter={isActive ? focusCounter : undefined}
            showLatest={
              latestRequest?.sessionId === tab.sessionId ? latestRequest.count : undefined
            }
            draft={inputDraftsBySessionId[tab.sessionId] ?? ""}
            questionnaireDrafts={questionnaireDraftsBySessionId[tab.sessionId] ?? EMPTY_DRAFTS}
            continuesElsewhere={continuedTabs.includes(tab.sessionId)}
            actions={actions}
          />
        );
      })}
      {tabs.length === 0 ? (
        <div className="pi-session-placeholder pi-session-placeholder--cockpit">
          <div className="pi-session-line prompt">No AI session open</div>
          <div className="pi-session-line">
            Use the Editor toolbar 🤖 action or ⌘⇧N to start a Pi Harness session.
          </div>
        </div>
      ) : null}
    </div>
  );
});

function useSessionListInteraction(
  tabs: PiSessionTabView[],
  setInteraction: (held: boolean) => void,
  list: RefObject<HTMLDivElement | null>,
  visible: boolean,
) {
  const pointerInside = useRef(false);
  const pressedPointer = useRef<number | null>(null);
  const actionTarget = useRef<string | null>(null);
  const publish = useCallback(() => {
    setInteraction(pointerInside.current || pressedPointer.current !== null);
  }, [setInteraction]);
  const begin = useCallback((identity: string) => {
    actionTarget.current = identity;
  }, []);
  const commit = useCallback((identity: string) => {
    const valid = actionTarget.current === null || actionTarget.current === identity;
    actionTarget.current = null;
    return valid;
  }, []);

  useEffect(() => {
    if (
      actionTarget.current &&
      !tabs.some((tab) => `${tab.sessionId}:${tab.cockpitSessionId}` === actionTarget.current)
    ) {
      actionTarget.current = "cancelled";
    }
  }, [tabs]);

  useEffect(() => {
    if (!visible) return;
    const endPress = (event: PointerEvent) => {
      if (pressedPointer.current === null || pressedPointer.current !== event.pointerId) return;
      if (event.type === "pointercancel") actionTarget.current = "cancelled";
      pressedPointer.current = null;
      publish();
    };
    const windowBlur = () => {
      actionTarget.current = "cancelled";
      pressedPointer.current = null;
      publish();
    };
    pointerInside.current = list.current?.matches(":hover") ?? false;
    publish();
    window.addEventListener("pointerup", endPress, true);
    window.addEventListener("pointercancel", endPress, true);
    window.addEventListener("blur", windowBlur);
    return () => {
      window.removeEventListener("pointerup", endPress, true);
      window.removeEventListener("pointercancel", endPress, true);
      window.removeEventListener("blur", windowBlur);
      pointerInside.current = false;
      pressedPointer.current = null;
      actionTarget.current = null;
      setInteraction(false);
    };
  }, [list, publish, setInteraction, visible]);

  return {
    begin,
    commit,
    handlers: {
      onPointerEnter() {
        pointerInside.current = true;
        publish();
      },
      onPointerLeave() {
        pointerInside.current = false;
        publish();
      },
      onPointerDownCapture(event: React.PointerEvent<HTMLDivElement>) {
        actionTarget.current = null;
        pressedPointer.current = event.pointerId;
        publish();
      },
      onKeyDownCapture(event: React.KeyboardEvent<HTMLDivElement>) {
        if (event.key === "Escape") actionTarget.current = "cancelled";
      },
      onContextMenu(event: React.MouseEvent<HTMLDivElement>) {
        event.preventDefault();
      },
    },
  };
}

const sidebarTypeMarkers: Record<PiSessionDisplayType, { label: string; path: string }> = {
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
  reviewer: {
    label: "Reviewer",
    path: "M5 1.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M7.5 7.5 11 11",
  },
  friction: {
    label: "Friction",
    path: "M6 1.5 11 10.5H1z M6 4.5v2.5m0 1.5h.01",
  },
  duty: {
    label: "Duty",
    path: "M6 1 10.5 2.8v3C10.5 8.5 8.5 10.3 6 11 3.5 10.3 1.5 8.5 1.5 5.8v-3z",
  },
  other: {
    label: "AI session",
    path: "M1.5 2.5h9v6h-5l-2.5 2v-2h-1.5z",
  },
};

function SidebarSessionTypeIcon({ role = "other" }: { role?: PiSessionDisplayType }) {
  const marker = sidebarTypeMarkers[role];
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

function sidebarTabDescription({
  displayRole = "other",
  taskProgressPercent,
  followUpWorker,
}: PiSessionTabView) {
  const type = sidebarTypeMarkers[displayRole].label;
  const followUp = followUpWorker ? "Follow-up" : undefined;
  const progress =
    taskProgressPercent == null ? undefined : `Task checklist progress: ${taskProgressPercent}%`;
  return [type, followUp, progress].filter(Boolean).join(" · ") || undefined;
}

const SidebarSessionRow = memo(function SidebarSessionRow({
  tab,
  isActive,
  begin,
  commit,
  selectPiSession,
  closePiSession,
  pin,
  isPinned,
  togglePin,
  childOf,
  disclosure,
  tabRef,
  onDisclosureKey,
}: Pick<PiSessionShellContextValue, "selectPiSession" | "closePiSession"> &
  SessionTreeRowExtras & {
    tab: PiSessionTabView;
    isActive: boolean;
    pin: PinnedSession | null;
    isPinned: boolean;
    togglePin: (pin: PinnedSession) => void;
    begin: (identity: string) => void;
    commit: (identity: string) => boolean;
  }) {
  const identity = `${tab.sessionId}:${tab.cockpitSessionId}`;
  const dispatch = useAppDispatch();
  const titleId = useId();
  const statusId = useId();
  const statusClass = piSessionStatusClass(tab.status);
  const questions = useAppSelector((state) => state.piRpc.sessions[tab.sessionId]?.openQuestions);
  const waiting = questions ? `${questions} question${questions === 1 ? "" : "s"}` : undefined;
  return (
    <div className={`pi-session-sidebar-row ${statusClass}`}>
      <button
        ref={tabRef}
        type="button"
        data-pi-session-id={tab.sessionId}
        draggable={false}
        className={`tree-button pi-session-tab-button ${statusClass}${isActive ? " active" : ""}`}
        onPointerDown={() => begin(identity)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") begin(identity);
          onDisclosureKey?.(event);
        }}
        onClick={() => {
          if (commit(identity)) selectPiSession(tab.sessionId);
        }}
        role="tab"
        aria-selected={isActive}
        aria-labelledby={`${titleId} ${statusId}`}
        aria-description={[
          sidebarTabDescription(tab),
          waiting && `${waiting} for you`,
          childOf && `Child of ${childOf}`,
        ]
          .filter(Boolean)
          .join(" · ")}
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
          <span className="pi-session-tab-label" id={titleId}>
            <span>{tab.label}</span>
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
            begin(identity);
          }}
          onKeyUp={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.stopPropagation();
            if (commit(identity)) void closePiSession(tab.sessionId);
          }}
          onClick={(event) => {
            event.stopPropagation();
            if (commit(identity)) void closePiSession(tab.sessionId);
          }}
        >
          ×
        </span>
      </button>
      <div className="pi-session-tab-subtitle">
        <SidebarSessionTypeIcon role={tab.displayRole} />
        {tab.displayRole === "duty" ? <span className="pi-session-tab-role-tag">Duty</span> : null}
        {waiting ? (
          <button
            type="button"
            className="pi-session-tab-waiting-tag"
            aria-label={`Open brief: ${waiting} for you`}
            title={`${waiting} for you. Open the brief`}
            onPointerDown={() => begin(identity)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") begin(identity);
            }}
            onClick={() => {
              if (!commit(identity)) return;
              selectPiSession(tab.sessionId);
              dispatch(cockpitRailPanelSet({ panel: "brief", rpcSessionId: tab.sessionId }));
            }}
          >
            {waiting}
          </button>
        ) : null}
        {tab.followUpWorker ? <span className="pi-session-tab-role-tag">Follow-up</span> : null}
        <span className="pi-session-tab-status-dot" aria-hidden="true" />
        <span
          id={statusId}
          className={[
            "pi-session-tab-status-word",
            tab.status === "connected" || tab.status === "idle" || tab.status === "running"
              ? "pi-session-tab-status-screen-reader"
              : null,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {tab.status === "connected" ? "idle" : tab.status}
        </span>
        {disclosure}
        {pin ? (
          <SessionPinButton
            label={tab.label}
            pinned={isPinned}
            onPointerDown={() => begin(identity)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") begin(identity);
            }}
            onClick={() => {
              if (commit(identity)) togglePin(pin);
            }}
          />
        ) : null}
      </div>
    </div>
  );
});

const sessionSubtabs = ["open", "pinned"] as const;

export function PiSessionsSidebarPane() {
  const subtab = useAppSelector((state) => state.uiPrefs.aiSessionsSubtab) ?? "open";
  const dispatch = useAppDispatch();
  return (
    <section className="task-surface pi-sessions-sidebar-surface" aria-label="AI Sessions">
      <div className="section-title-row">
        <div className="section-title no-margin">AI Sessions</div>
      </div>
      <div className="files-subtabs" role="tablist" aria-label="AI Sessions views">
        {sessionSubtabs.map((name) => (
          <button
            key={name}
            type="button"
            id={`ai-sessions-${name}-tab`}
            role="tab"
            aria-selected={subtab === name}
            aria-controls={`ai-sessions-${name}-pane`}
            tabIndex={subtab === name ? 0 : -1}
            className="files-subtab"
            onClick={() => dispatch(userAiSessionsSubtabChanged(name))}
            onKeyDown={(event) => {
              let next: typeof name;
              if (event.key === "Home") next = "open";
              else if (event.key === "End") next = "pinned";
              else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                next = name === "open" ? "pinned" : "open";
              } else return;
              event.preventDefault();
              dispatch(userAiSessionsSubtabChanged(next));
              document.getElementById(`ai-sessions-${next}-tab`)?.focus();
            }}
          >
            {name === "open" ? "Open" : "Pinned"}
          </button>
        ))}
      </div>
      <div
        id="ai-sessions-open-pane"
        className="pi-sessions-subpane"
        role="tabpanel"
        aria-labelledby="ai-sessions-open-tab"
        hidden={subtab !== "open"}
        inert={subtab !== "open"}
      >
        <OpenSessionsList visible={subtab === "open"} />
      </div>
      <div
        id="ai-sessions-pinned-pane"
        className="pi-sessions-subpane"
        role="tabpanel"
        aria-labelledby="ai-sessions-pinned-tab"
        hidden={subtab !== "pinned"}
      >
        {subtab === "pinned" ? <PinnedSessionsList /> : null}
      </div>
    </section>
  );
}

function OpenSessionsList({ visible }: { visible: boolean }) {
  const {
    tabs,
    epicSlugsById,
    canOpenPiSession,
    selectPiSession,
    closePiSession,
    setSessionListInteraction,
  } = usePiSessionShell();
  const activeSessionId = useContext(ActivePiSessionContext);
  const { rows, toggle } = useOpenSessionPins(tabs);
  const listRef = useRef<HTMLDivElement>(null);
  const interaction = useSessionListInteraction(
    tabs,
    setSessionListInteraction,
    listRef,
    visible && tabs.length > 0,
  );

  return (
    <>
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
          <SessionTreeRows
            rows={rows}
            renderHeading={(epicId) => (
              <SessionGroupHeading epicId={epicId} epicSlugsById={epicSlugsById} />
            )}
            renderRow={({ tab, pin, isPinned }, extras) => (
              <SidebarSessionRow
                tab={tab}
                isActive={activeSessionId === tab.sessionId}
                begin={interaction.begin}
                commit={interaction.commit}
                selectPiSession={selectPiSession}
                closePiSession={closePiSession}
                pin={pin}
                isPinned={isPinned}
                togglePin={toggle}
                {...extras}
              />
            )}
          />
        </div>
      )}
    </>
  );
}

function SessionGroupHeading({
  epicId,
  epicSlugsById,
}: {
  epicId?: string | null;
  epicSlugsById?: ReadonlyMap<string, string>;
}) {
  const slug = epicId ? epicSlugsById?.get(epicId)?.trim() : undefined;
  return (
    <div className="pi-session-group-heading" role="heading" aria-level={3}>
      {epicId ? (slug ? `${epicId} · ${slug}` : epicId) : "Other"}
    </div>
  );
}

function PinnedSessionsList() {
  const shell = usePiSessionShell();
  const { workspaceRoot, unavailable, groups, toggle } = usePinnedSessionGroups(shell.tabs);
  if (unavailable)
    return (
      <EmptyState
        title="Pinned sessions unavailable"
        body="This app could not read your saved pins."
      />
    );
  if (!workspaceRoot || groups.length === 0)
    return (
      <EmptyState
        title="No pinned sessions"
        body="Pin a session from Open to find it here later."
      />
    );
  return (
    <div className="pi-session-tab-list pi-session-sidebar-list">
      {groups.flatMap(({ epicId, rows }) => [
        <SessionGroupHeading
          key={`heading:${epicId ?? "other"}`}
          epicId={epicId}
          epicSlugsById={shell.epicSlugsById}
        />,
        ...rows.map(({ pin, openTab }) => (
          <PinnedSessionRow
            key={JSON.stringify([workspaceRoot, pin.path])}
            pin={pin}
            workspaceRoot={workspaceRoot}
            openTab={openTab}
            shell={shell}
            toggle={toggle}
          />
        )),
      ])}
    </div>
  );
}

const pinnedStateMarkers = {
  open: { label: "Open", tooltip: "Open in a tab" },
  closed: { label: "Closed", tooltip: "Closed: select to reopen" },
} as const;

function PinnedStateIcon({ state }: { state: PinnedResumeState }) {
  const marker = pinnedStateMarkers[state];
  return (
    <span
      className="pi-session-pinned-state-icon"
      role="img"
      aria-label={marker.label}
      title={marker.tooltip}
    >
      <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        {state === "open" ? (
          <circle cx="6" cy="6" r="3.5" fill="currentColor" />
        ) : (
          <circle cx="6" cy="6" r="3" fill="none" stroke="currentColor" strokeWidth={1.5} />
        )}
      </svg>
    </span>
  );
}

function PinnedSessionRow({
  pin,
  workspaceRoot,
  openTab,
  shell,
  toggle,
}: {
  pin: PinnedSession;
  workspaceRoot: string;
  openTab: PiSessionTabView | undefined;
  shell: PiSessionShellContextValue;
  toggle: (pin: PinnedSession) => void;
}) {
  const active = useContext(ActivePiSessionContext);
  const statusId = useId();
  const { state, status, disabled, error, activate } = usePinnedSessionResume(
    pin,
    workspaceRoot,
    openTab,
    shell,
  );
  const selected = openTab !== undefined && openTab.sessionId === active;
  const label = openTab?.label ?? pin.label;
  const description = [state ? pinnedStateMarkers[state].label : null, status]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="pi-session-pinned-item">
      <div className="pi-session-sidebar-row pi-session-pinned-row">
        <button
          type="button"
          className={`tree-button pi-session-tab-button${selected ? " active" : ""}`}
          aria-current={selected || undefined}
          aria-label={label}
          aria-describedby={statusId}
          onClick={() => void activate()}
          disabled={disabled}
          title={label}
        >
          <span className="pi-session-tab-main">
            <span className="pi-session-tab-label">
              <span>{label}</span>
            </span>
          </span>
        </button>
        <div className="pi-session-tab-subtitle pi-session-pinned-status">
          <SidebarSessionTypeIcon role={pin.kind === "epic" ? "epic" : "other"} />
          {state ? <PinnedStateIcon state={state} /> : null}
          <span id={statusId} className="pi-session-tab-status-screen-reader">
            {description}
          </span>
          {status ? (
            <span className="pi-session-tab-status-word" aria-hidden="true">
              {status}
            </span>
          ) : null}
          <SessionPinButton label={label} pinned onClick={() => toggle(pin)} />
        </div>
      </div>
      {error ? (
        <div className="pi-session-pin-error" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}

export function PiSessionHarnessDock() {
  const { registerHarnessHost } = usePiSessionShell();
  return <div className="pi-session-cockpit-dock" ref={registerHarnessHost} />;
}
