import { useContext, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import type { AppDispatch, RootState } from "../../../store/store";
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
import { userOpenLogPreview } from "../../editor/commands";
import { toolLogReferences, type ToolLogReference } from "../domain/toolLogReferences";

const noSubscribe = () => () => {};

export function ToolLogText({
  text,
  mode,
  origin,
  streaming = false,
}: {
  text: string;
  mode: "input" | "output";
  origin?: ToolLogOrigin;
  streaming?: boolean;
}) {
  const references = toolLogReferences(text, mode, origin, streaming);
  return references.length ? (
    <ToolLogLinks text={text} references={references} origin={origin} />
  ) : (
    <>{text}</>
  );
}
function ToolLogLinks({
  text,
  references,
  origin,
}: {
  text: string;
  references: ToolLogReference[];
  origin?: ToolLogOrigin;
}) {
  // Pure renderer fixtures may omit Redux. Production owns navigation through
  // the normal provider, and only this explicit user gesture invokes the editor.
  const context = useContext(ReactReduxContext);
  const selectedRoot = useSyncExternalStore(
    context?.store.subscribe ?? noSubscribe,
    () => (context?.store.getState() as RootState | undefined)?.workspace.summary?.root,
    () => undefined,
  );
  const unavailable = !selectedRoot
    ? "No workspace is selected"
    : origin && origin.workspaceRoot !== selectedRoot
      ? "Origin workspace is no longer selected"
      : undefined;
  const result = [];
  let offset = 0;
  for (const reference of references) {
    result.push(text.slice(offset, reference.start));
    const label = text.slice(reference.start, reference.end);
    const target = reference.target;
    result.push(
      target && context ? (
        <button
          key={reference.start}
          type="button"
          className="tool-log-link"
          disabled={!!unavailable}
          title={unavailable ?? `Open read-only log preview: ${target}`}
          onClick={(event) => {
            event.stopPropagation();
            const state = context.store.getState() as RootState;
            const workspace = origin?.workspaceRoot ?? state.workspace.summary?.root;
            if (workspace)
              void (context.store.dispatch as AppDispatch)(
                userOpenLogPreview({ workspace, path: target }),
              );
          }}
        >
          {label}
        </button>
      ) : (
        <span
          key={reference.start}
          className={target ? undefined : "tool-log-unresolved"}
          title={reference.reason}
        >
          {label}
        </span>
      ),
    );
    offset = reference.end;
  }
  result.push(text.slice(offset));
  return <>{result}</>;
}
