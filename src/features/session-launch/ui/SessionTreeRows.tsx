import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type KeyboardEvent,
} from "react";
import type { projectOpenSessionPins } from "../domain/pinnedSessions";
import { sessionTreeRows } from "../domain/sessionTree";
import { ActivePiSessionContext } from "../hooks/usePiSessionShell";
import { useSessionTreeParents } from "../hooks/useSessionTreeParents";

type OpenRow = ReturnType<typeof projectOpenSessionPins>[number];

interface TreeDisclosure {
  held: boolean;
  collapsed: ReadonlySet<string>;
  setExpanded: (parent: string, expanded: boolean) => void;
  revealSelection: (selection: string, parent: string) => void;
}

const TreeDisclosureContext = createContext<TreeDisclosure>({
  held: false,
  collapsed: new Set(),
  setExpanded: () => undefined,
  revealSelection: () => undefined,
});

function expandedSet(collapsed: ReadonlySet<string>, parent: string, expanded: boolean) {
  if (collapsed.has(parent) !== expanded) return collapsed;
  const next = new Set(collapsed);
  if (expanded) next.delete(parent);
  else next.add(parent);
  return next;
}

export function SessionTreeDisclosureProvider({
  held,
  children,
}: {
  held: boolean;
  children: ReactNode;
}) {
  const active = useContext(ActivePiSessionContext);
  const [state, setState] = useState({
    active,
    revealed: false,
    collapsed: new Set<string>() as ReadonlySet<string>,
  });
  if (state.active !== active) setState({ ...state, active, revealed: false });
  const setExpanded = useCallback((parent: string, expanded: boolean) => {
    setState((current) => {
      const collapsed = expandedSet(current.collapsed, parent, expanded);
      return collapsed === current.collapsed ? current : { ...current, collapsed };
    });
  }, []);
  const revealSelection = useCallback((selection: string, parent: string) => {
    setState((current) =>
      current.active !== selection || current.revealed
        ? current
        : {
            ...current,
            revealed: true,
            collapsed: expandedSet(current.collapsed, parent, true),
          },
    );
  }, []);
  const value = useMemo(
    () => ({ held, collapsed: state.collapsed, setExpanded, revealSelection }),
    [held, state.collapsed, setExpanded, revealSelection],
  );
  return <TreeDisclosureContext.Provider value={value}>{children}</TreeDisclosureContext.Provider>;
}

export interface SessionTreeRowExtras {
  childOf?: string;
  disclosure?: ReactNode;
  tabRef?: Ref<HTMLButtonElement>;
  onDisclosureKey?: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

type RenderRow = (row: OpenRow, extras?: SessionTreeRowExtras) => ReactNode;

function TreeEntry({
  row,
  children,
  renderRow,
}: {
  row: OpenRow;
  children: readonly OpenRow[];
  renderRow: RenderRow;
}) {
  const { collapsed, setExpanded } = useContext(TreeDisclosureContext);
  const { sessionId, label } = row.tab;
  const groupId = useId();
  const tabRef = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  if (!children.length) return renderRow(row);
  const expanded = !collapsed.has(sessionId);
  const toggle = (open: boolean) => {
    if (!open && group.current?.contains(document.activeElement)) tabRef.current?.focus();
    setExpanded(sessionId, open);
  };
  const count = children.length;
  const running = children.filter(({ tab }) => tab.status === "running").length;
  const countText = `${count} ${count === 1 ? "session" : "sessions"}`;
  return (
    <>
      {renderRow(row, {
        tabRef,
        onDisclosureKey(event) {
          if (
            event.target !== event.currentTarget ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey
          )
            return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          toggle(event.key === "ArrowRight");
        },
        disclosure: (
          <button
            type="button"
            className="pi-session-tree-disclosure"
            aria-label={`${expanded ? "Collapse" : "Expand"} ${countText}`}
            aria-controls={groupId}
            aria-expanded={expanded}
            title={`${countText} · ${running} running`}
            onMouseDown={(event) => {
              if (expanded && group.current?.contains(document.activeElement))
                event.preventDefault();
            }}
            onClick={() => toggle(!expanded)}
          >
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path
                d="m4 2.5 3.5 3.5L4 9.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {!expanded && (
              <span className="pi-session-tree-count" aria-hidden="true">
                {count}
              </span>
            )}
          </button>
        ),
      })}
      <div
        id={groupId}
        ref={group}
        className="pi-session-tree-children"
        role="group"
        aria-label={`Sessions under ${label}`}
        hidden={!expanded}
      >
        {expanded &&
          children.map((child) => (
            <Fragment key={child.tab.sessionId}>{renderRow(child, { childOf: label })}</Fragment>
          ))}
      </div>
    </>
  );
}

export function SessionTreeRows({
  rows,
  renderRow,
  renderHeading,
}: {
  rows: readonly OpenRow[];
  renderRow: RenderRow;
  renderHeading: (groupId: string | null | undefined) => ReactNode;
}) {
  const { held, revealSelection } = useContext(TreeDisclosureContext);
  const active = useContext(ActivePiSessionContext);
  const tabs = useMemo(() => rows.map(({ tab }) => tab), [rows]);
  const parents = useSessionTreeParents(tabs, held);
  const tree = sessionTreeRows(rows, parents);
  const activeParent = tree.find(({ children }) =>
    children.some(({ row }) => row.tab.sessionId === active),
  )?.row.tab.sessionId;
  useLayoutEffect(() => {
    if (active && activeParent) revealSelection(active, activeParent);
  }, [active, activeParent, revealSelection]);
  return tree.map(({ row, startsGroup, children }) => (
    <Fragment key={row.tab.sessionId}>
      {startsGroup && renderHeading(row.tab.groupId)}
      <TreeEntry row={row} children={children.map((child) => child.row)} renderRow={renderRow} />
    </Fragment>
  ));
}
