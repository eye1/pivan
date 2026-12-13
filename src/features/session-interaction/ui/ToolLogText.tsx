import { useContext, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import type { AppDispatch, RootState } from "../../../store/store";
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
import { openFile } from "../../editor/commands";
import { toolLogReferences, type ToolLogReference } from "../domain/toolLogReferences";
import { toolLogLinkUnavailable } from "../domain/toolLogLink";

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
  const context = useContext(ReactReduxContext);
  const selectedRoot = useSyncExternalStore(
    context?.store.subscribe ?? noSubscribe,
    () => (context?.store.getState() as RootState | undefined)?.workspace.summary?.root,
    () => undefined,
  );
  const unavailable = toolLogLinkUnavailable(selectedRoot, origin?.workspaceRoot);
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
          title={unavailable ?? `Open file: ${target}`}
          onClick={(event) => {
            event.stopPropagation();
            const state = context.store.getState() as RootState;
            if (toolLogLinkUnavailable(state.workspace.summary?.root, origin?.workspaceRoot))
              return;
            void (context.store.dispatch as AppDispatch)(
              openFile({ path: target, source: "project" }),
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
