import {
  Fragment,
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
import type { PiSessionDisplayType } from "../../../shared/piSessionIdentity";
import { EmptyState } from "../../../sharedComponents";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { userAiSessionsSubtabChanged } from "../../../store/slices/uiPrefsSlice";
import {
  ActivePiSessionContext,
  usePiSessionShell,
  type PiSessionShellContextValue,
  type PiSessionTabView,
} from "../hooks/usePiSessionShell";
import { piSessionStatusClass } from "../domain/shellModel";
import { groupPinnedSessions, pinnableSession, type PinnedSession } from "../domain/pinnedSessions";
import { usePinnedSessions, useSessionPathsByTab } from "../hooks/usePinnedSessions";
import { SessionPinButton } from "./SessionPinButton";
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
  focusCounter,
  draft,
  questionnaireDrafts,
  actions,
}: {
  tab: PiSessionTabView;
  isActive: boolean;
  retainTranscript: boolean;
  focusCounter?: number;
  draft: string;
  questionnaireDrafts: QuestionnaireDraftsByInstance;
  actions: HarnessActions;
}) {
  const id = tab.sessionId;
  const callbacks = useMemo(
    () => ({
      onRename: (name: string) => actions.renamePiSession(id, name),
      onCommandRename: (name: string) => actions.commandRenamePiSession(id, name),
      onDraftTextChange: (value: string) => actions.setInputDraftForSession(id, value),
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
        defaultSessionName={tab.label}
        initializeName={!actions.isRecoveredSession?.(id)}
        generateDefaultSessionName={actions.generateDefaultSessionName}
        draftText={draft}
        questionnaireDrafts={questionnaireDrafts}
        isActive={isActive}
        retainTranscript={retainTranscript}
      />
    </div>
  );
});

export const PiSessionHarnessStack = memo(function PiSessionHarnessStack({
  tabs,
  effectiveActivePiSessionId,
  focusCounter,
  inputDraftsBySessionId,
  questionnaireDraftsBySessionId,
  isRecoveredSession,
  renamePiSession,
  commandRenamePiSession,
  generateDefaultSessionName,
  setInputDraftForSession,
  setQuestionnaireDraftForSession,
  clearQuestionnaireDraftForSession,
  onResponseListenerReady,
}: HarnessActions & {
  tabs: PiSessionTabView[];
  effectiveActivePiSessionId: string | null;
  focusCounter: number;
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

  return (
    <div className="pi-session-stack pi-session-stack--cockpit">
      {tabs.map((tab) => {
        const isActive = effectiveActivePiSessionId === tab.sessionId;
        return (
          <PiSessionHarness
            key={tab.sessionId}
            tab={tab}
            isActive={isActive}
            retainTranscript={tab.sessionId === previous}
            focusCounter={isActive ? focusCounter : undefined}
            draft={inputDraftsBySessionId[tab.sessionId] ?? ""}
            questionnaireDrafts={questionnaireDraftsBySessionId[tab.sessionId] ?? EMPTY_DRAFTS}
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
  setInteraction: (held: boolean, safeRelease?: boolean) => void,
  list: RefObject<HTMLDivElement | null>,
  visible: boolean,
) {
  const interaction = useRef({ pointer: false, focus: false, action: false, closing: false });
  const actionTarget = useRef<string | null>(null);
  const publish = useCallback(
    (safeRelease = false) => {
      const current = interaction.current;
      setInteraction(
        current.pointer || current.focus || current.action || current.closing,
        safeRelease,
      );
    },
    [setInteraction],
  );
  const begin = useCallback(
    (identity: string) => {
      actionTarget.current = identity;
      interaction.current.action = true;
      interaction.current.closing = false;
      publish();
    },
    [publish],
  );
  const commit = useCallback(
    (identity: string, closing: boolean) => {
      const valid = actionTarget.current === null || actionTarget.current === identity;
      actionTarget.current = null;
      interaction.current.action = false;
      if (valid && closing) interaction.current.closing = true;
      publish();
      return valid;
    },
    [publish],
  );

  useEffect(() => {
    if (
      actionTarget.current &&
      !tabs.some((tab) => `${tab.sessionId}:${tab.cockpitSessionId}` === actionTarget.current)
    ) {
      actionTarget.current = "cancelled";
    }
  }, [tabs]);

  useEffect(() => {
    if (!visible) {
      interaction.current = { pointer: false, focus: false, action: false, closing: false };
      actionTarget.current = null;
      setInteraction(false, true);
      return () => setInteraction(true);
    }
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
  }, [setInteraction, list, visible]);

  return {
    begin,
    commit,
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

function sidebarTabDescription({ displayRole = "other", taskProgressPercent }: PiSessionTabView) {
  const type = sidebarTypeMarkers[displayRole].label;
  const progress =
    taskProgressPercent == null ? undefined : `Task checklist progress: ${taskProgressPercent}%`;
  return [type, progress].filter(Boolean).join(" · ") || undefined;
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
}: Pick<PiSessionShellContextValue, "selectPiSession" | "closePiSession"> & {
  tab: PiSessionTabView;
  isActive: boolean;
  pin: PinnedSession | null;
  isPinned: boolean;
  togglePin: (pin: PinnedSession) => void;
  begin: (identity: string) => void;
  commit: (identity: string, closing: boolean) => boolean;
}) {
  const identity = `${tab.sessionId}:${tab.cockpitSessionId}`;
  const titleId = useId();
  const statusId = useId();
  const statusClass = piSessionStatusClass(tab.status);
  return (
    <div className={`pi-session-sidebar-row ${statusClass}`}>
      <button
        type="button"
        data-pi-session-id={tab.sessionId}
        draggable={false}
        className={`tree-button pi-session-tab-button ${statusClass}${isActive ? " active" : ""}`}
        onPointerDown={() => begin(identity)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") begin(identity);
        }}
        onClick={() => {
          if (commit(identity, false)) selectPiSession(tab.sessionId);
        }}
        role="tab"
        aria-selected={isActive}
        aria-labelledby={`${titleId} ${statusId}`}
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
            if (commit(identity, true)) void closePiSession(tab.sessionId);
          }}
          onClick={(event) => {
            event.stopPropagation();
            if (commit(identity, true)) void closePiSession(tab.sessionId);
          }}
        >
          ×
        </span>
      </button>
      <div className="pi-session-tab-subtitle">
        <SidebarSessionTypeIcon role={tab.displayRole} />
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
        {pin ? (
          <SessionPinButton
            label={tab.label}
            pinned={isPinned}
            onPointerDown={() => begin(identity)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") begin(identity);
            }}
            onClick={() => {
              if (commit(identity, false)) togglePin(pin);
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
  const { workspaceRoot, read, toggle } = usePinnedSessions();
  const paths = useSessionPathsByTab(tabs);
  const pinnedPaths = new Set(read.state === "ready" ? read.entries.map((pin) => pin.path) : []);
  const listRef = useRef<HTMLDivElement>(null);
  const interaction = useSessionListInteraction(tabs, setSessionListInteraction, listRef, visible);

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
          {tabs.map((tab, index) => (
            <Fragment key={tab.sessionId}>
              {index === 0 || tabs[index - 1].groupId !== tab.groupId ? (
                <SessionGroupHeading epicId={tab.groupId} epicSlugsById={epicSlugsById} />
              ) : null}
              <SidebarSessionRow
                tab={tab}
                isActive={activeSessionId === tab.sessionId}
                begin={interaction.begin}
                commit={interaction.commit}
                selectPiSession={selectPiSession}
                closePiSession={closePiSession}
                pin={
                  workspaceRoot && read.state === "ready"
                    ? pinnableSession(
                        tab.displayRole ?? "other",
                        paths.get(tab.sessionId),
                        tab.label,
                        tab.groupId,
                      )
                    : null
                }
                isPinned={pinnedPaths.has(paths.get(tab.sessionId) ?? "")}
                togglePin={toggle}
              />
            </Fragment>
          ))}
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
  const { workspaceRoot, read, toggle } = usePinnedSessions();
  const paths = useSessionPathsByTab(shell.tabs);
  const openByPath = new Map(shell.tabs.map((tab) => [paths.get(tab.sessionId), tab]));
  if (read.state === "unsupported")
    return (
      <EmptyState
        title="Pinned sessions unavailable"
        body="This app could not read your saved pins."
      />
    );
  if (!workspaceRoot || read.entries.length === 0)
    return (
      <EmptyState
        title="No pinned sessions"
        body="Pin a session from Open to find it here later."
      />
    );
  return (
    <div className="pi-session-tab-list pi-session-sidebar-list">
      {groupPinnedSessions(read.entries).flatMap(({ epicId, pins }) => [
        <SessionGroupHeading
          key={`heading:${epicId ?? "other"}`}
          epicId={epicId}
          epicSlugsById={shell.epicSlugsById}
        />,
        ...pins.map((pin) => (
          <PinnedSessionRow
            key={JSON.stringify([workspaceRoot, pin.path])}
            pin={pin}
            workspaceRoot={workspaceRoot}
            openTab={openByPath.get(pin.path)}
            shell={shell}
            toggle={toggle}
          />
        )),
      ])}
    </div>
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
  const { status, disabled, error, activate } = usePinnedSessionResume(
    pin,
    workspaceRoot,
    openTab,
    shell,
  );
  const selected = openTab !== undefined && openTab.sessionId === active;
  const label = openTab?.label ?? pin.label;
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
          <span id={statusId} className="pi-session-tab-status-word">
            {status}
          </span>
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
