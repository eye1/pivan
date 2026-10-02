import { useContext, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import type { AppDispatch, RootState } from "../../../store/store";
import { openLiveLog } from "../../editor/commands";

const noSubscribe = () => () => {};
/** Shared renderers may also run without an app store; those callers stay plain text. */
export function useLiveLogLinks() {
  const context = useContext(ReactReduxContext);
  const store = context?.store;
  const workspace = useSyncExternalStore(
    store ? (notify) => store.subscribe(notify) : noSubscribe,
    () => (store ? ((store.getState() as RootState).workspace.summary?.root ?? "") : ""),
  );
  return {
    workspace,
    open: (path: string) => {
      if (store)
        void (store.dispatch as AppDispatch)(openLiveLog({ workspaceRoot: workspace, path }));
    },
  };
}
